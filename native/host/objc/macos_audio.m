#import <Cocoa/Cocoa.h>
#import <AVFoundation/AVFoundation.h>
#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/CoreAudio.h>
#import <CoreMedia/CoreMedia.h>
#import <sys/stat.h>
#import <math.h>
#import <pthread.h>
#import <stdatomic.h>
#import <stdio.h>
#import <stdlib.h>
#import <string.h>

#include "macos_internal.h"

/* =========================================================================
 * Thin macOS Hardware Audio & Media Adapter
 *   - CoreAudio input device enumeration (UID, name, transport, BT, default)
 *   - AudioQueue 16 kHz mono f32 capture by CoreAudio DeviceUID (zero-leak stop)
 *   - Cached 4-slot NSSound native earcons
 *   - Streaming 16 kHz mono f32 media decoder (ExtAudioFile + AVAssetReader fallback)
 * All selection policy, CaptureHealth state machine, and earcon PCM synthesis live in Rust.
 * ========================================================================= */

static void lede_mac_write_err(const char *msg, char *err, size_t err_len) {
    if (err && err_len > 0) {
        snprintf(err, err_len, "%s", msg ? msg : "unknown error");
    }
}

static inline float lede_sanitize_sample(float v) {
    if (!isfinite(v)) return 0.0f;
    if (v > 1.0f) return 1.0f;
    if (v < -1.0f) return -1.0f;
    return v;
}

static void lede_copy_cfstring_utf8(CFStringRef ref, char *dst, size_t dst_cap) {
    if (!dst || dst_cap == 0) return;
    dst[0] = '\0';
    if (!ref) return;
    if (!CFStringGetCString(ref, dst, (CFIndex)dst_cap, kCFStringEncodingUTF8)) {
        @autoreleasepool {
            const char *utf8 = [(__bridge NSString *)ref UTF8String];
            if (utf8) {
                strlcpy(dst, utf8, dst_cap);
            }
        }
    }
}

static BOOL lede_device_has_input(AudioDeviceID dev) {
    AudioObjectPropertyAddress cfgAddr = {
        kAudioDevicePropertyStreamConfiguration,
        kAudioObjectPropertyScopeInput,
        kAudioObjectPropertyElementMain
    };
    UInt32 sz = 0;
    if (AudioObjectGetPropertyDataSize(dev, &cfgAddr, 0, NULL, &sz) != noErr
        || sz < (UInt32)sizeof(UInt32)) {
        return NO;
    }
    AudioBufferList *abl = (AudioBufferList *)malloc(sz);
    if (!abl) return NO;
    BOOL hasInput = NO;
    if (AudioObjectGetPropertyData(dev, &cfgAddr, 0, NULL, &sz, abl) == noErr) {
        size_t maxBufs = (sz >= offsetof(AudioBufferList, mBuffers))
            ? (sz - offsetof(AudioBufferList, mBuffers)) / sizeof(AudioBuffer)
            : 0;
        UInt32 nBufs = abl->mNumberBuffers;
        if ((size_t)nBufs > maxBufs) nBufs = (UInt32)maxBufs;
        for (UInt32 b = 0; b < nBufs; b++) {
            if (abl->mBuffers[b].mNumberChannels > 0) {
                hasInput = YES;
                break;
            }
        }
    }
    free(abl);
    return hasInput;
}

/* ---- 1. CoreAudio Input Device Enumeration ---- */

int32_t lede_macos_audio_enumerate(lede_mac_audio_device_t *out, size_t max_count) {
    if (!out || max_count == 0) {
        return 0;
    }

    AudioDeviceID defaultDev = kAudioObjectUnknown;
    AudioObjectPropertyAddress defAddr = {
        kAudioHardwarePropertyDefaultInputDevice,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain
    };
    UInt32 defSize = (UInt32)sizeof(defaultDev);
    (void)AudioObjectGetPropertyData(
        kAudioObjectSystemObject, &defAddr, 0, NULL, &defSize, &defaultDev
    );

    AudioObjectPropertyAddress devsAddr = {
        kAudioHardwarePropertyDevices,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain
    };
    UInt32 dataSize = 0;
    if (AudioObjectGetPropertyDataSize(
            kAudioObjectSystemObject, &devsAddr, 0, NULL, &dataSize) != noErr
        || dataSize < (UInt32)sizeof(AudioDeviceID)) {
        return 0;
    }

    AudioDeviceID *devs = (AudioDeviceID *)malloc(dataSize);
    if (!devs) return 0;

    size_t written = 0;
    if (AudioObjectGetPropertyData(
            kAudioObjectSystemObject, &devsAddr, 0, NULL, &dataSize, devs) == noErr) {
        UInt32 count = dataSize / (UInt32)sizeof(AudioDeviceID);
        for (UInt32 i = 0; i < count && written < max_count; i++) {
            AudioDeviceID dev = devs[i];
            if (!lede_device_has_input(dev)) continue;

            lede_mac_audio_device_t item;
            memset(&item, 0, sizeof(item));

            AudioObjectPropertyAddress uidAddr = {
                kAudioDevicePropertyDeviceUID,
                kAudioObjectPropertyScopeGlobal,
                kAudioObjectPropertyElementMain
            };
            CFStringRef uidRef = NULL;
            UInt32 uidSize = (UInt32)sizeof(uidRef);
            if (AudioObjectGetPropertyData(
                    dev, &uidAddr, 0, NULL, &uidSize, &uidRef) == noErr && uidRef != NULL) {
                lede_copy_cfstring_utf8(uidRef, item.uid, sizeof(item.uid));
                CFRelease(uidRef);
            }

            AudioObjectPropertyAddress nameAddr = {
                kAudioDevicePropertyDeviceNameCFString,
                kAudioObjectPropertyScopeGlobal,
                kAudioObjectPropertyElementMain
            };
            CFStringRef nameRef = NULL;
            UInt32 nameSize = (UInt32)sizeof(nameRef);
            if (AudioObjectGetPropertyData(
                    dev, &nameAddr, 0, NULL, &nameSize, &nameRef) == noErr && nameRef != NULL) {
                lede_copy_cfstring_utf8(nameRef, item.name, sizeof(item.name));
                CFRelease(nameRef);
            }

            if (item.uid[0] == '\0' && item.name[0] == '\0') {
                continue;
            }
            if (item.uid[0] == '\0') {
                strlcpy(item.uid, item.name, sizeof(item.uid));
            }
            if (item.name[0] == '\0') {
                strlcpy(item.name, item.uid, sizeof(item.name));
            }

            UInt32 transport = 0;
            UInt32 transSize = (UInt32)sizeof(transport);
            AudioObjectPropertyAddress transAddr = {
                kAudioDevicePropertyTransportType,
                kAudioObjectPropertyScopeGlobal,
                kAudioObjectPropertyElementMain
            };
            if (AudioObjectGetPropertyData(
                    dev, &transAddr, 0, NULL, &transSize, &transport) == noErr) {
                item.transport_type = (uint32_t)transport;
            }

            item.is_bluetooth = (transport == kAudioDeviceTransportTypeBluetooth
                                 || transport == kAudioDeviceTransportTypeBluetoothLE) ? 1 : 0;
            item.is_default = (defaultDev != kAudioObjectUnknown && dev == defaultDev) ? 1 : 0;

            out[written++] = item;
        }
    }

    free(devs);
    return (int32_t)written;
}

/* ---- 2. Native macOS AudioQueue 16 kHz Mono f32 Capture ---- */

#define LEDE_AQ_NUM_BUFFERS 3
#define LEDE_AQ_BUFFER_BYTES 2048 /* 512 f32 samples = 32ms @ 16,000 Hz */

typedef struct {
    AudioQueueRef queue;
    AudioQueueBufferRef buffers[LEDE_AQ_NUM_BUFFERS];
    void *user_ctx;
    pthread_mutex_t cb_mu;
    _Atomic int stopping;
} LedeMacAudioQueue;

static void lede_aq_input_cb(
    void *inUserData,
    AudioQueueRef inAQ,
    AudioQueueBufferRef inBuffer,
    const AudioTimeStamp *inStartTime,
    UInt32 inNumberPacketDescriptions,
    const AudioStreamPacketDescription *inPacketDescs
) {
    (void)inStartTime;
    (void)inNumberPacketDescriptions;
    (void)inPacketDescs;
    LedeMacAudioQueue *aq = (LedeMacAudioQueue *)inUserData;
    if (!aq || !inBuffer) return;

    /* AudioQueue delivers in steps of about 64 ms, and AudioQueueStop hands over what it still
       holds before it returns. Keep those samples (they are the end of the last word); only
       stop giving buffers back. */
    pthread_mutex_lock(&aq->cb_mu);
    UInt32 bytes = inBuffer->mAudioDataByteSize;
    size_t count = (size_t)(bytes / (UInt32)sizeof(float));
    if (count > 0 && inBuffer->mAudioData != NULL && aq->user_ctx != NULL) {
        lede_internal_push_audio_16k((const float *)inBuffer->mAudioData, count, aq->user_ctx);
    }
    if (atomic_load_explicit(&aq->stopping, memory_order_acquire) == 0) {
        (void)AudioQueueEnqueueBuffer(inAQ, inBuffer, 0, NULL);
    }
    pthread_mutex_unlock(&aq->cb_mu);
}

/* Connects to CoreAudio on a worker thread, so that neither the device list at start nor the
   first dictation waits for it. Opens no input stream: the microphone stays off. */
void lede_macos_audio_prewarm(void) {
    lede_mac_audio_device_t devices[1];
    (void)lede_macos_audio_enumerate(devices, 1);
}

void *lede_macos_audio_start_uid(const char *uid_or_null, void *user_ctx) {
    if (!user_ctx) return NULL;
    LedeMacAudioQueue *aq = (LedeMacAudioQueue *)calloc(1, sizeof(LedeMacAudioQueue));
    if (!aq) return NULL;
    if (pthread_mutex_init(&aq->cb_mu, NULL) != 0) {
        free(aq);
        return NULL;
    }
    aq->user_ctx = user_ctx;
    atomic_init(&aq->stopping, 0);

    AudioStreamBasicDescription asbd;
    memset(&asbd, 0, sizeof(asbd));
    asbd.mSampleRate       = 16000.0;
    asbd.mFormatID         = kAudioFormatLinearPCM;
    asbd.mFormatFlags      = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked;
    asbd.mFramesPerPacket  = 1;
    asbd.mChannelsPerFrame = 1;
    asbd.mBitsPerChannel   = 32;
    asbd.mBytesPerFrame    = 4;
    asbd.mBytesPerPacket   = 4;

    OSStatus err = AudioQueueNewInput(&asbd, lede_aq_input_cb, aq, NULL, NULL, 0, &aq->queue);
    if (err != noErr || !aq->queue) {
        pthread_mutex_destroy(&aq->cb_mu);
        free(aq);
        return NULL;
    }

    if (uid_or_null && uid_or_null[0] != '\0') {
        CFStringRef uid = CFStringCreateWithCString(
            kCFAllocatorDefault, uid_or_null, kCFStringEncodingUTF8
        );
        if (uid) {
            /* Best-effort CoreAudio UID routing; falls back to OS default if unplugged mid-race. */
            (void)AudioQueueSetProperty(
                aq->queue, kAudioQueueProperty_CurrentDevice, &uid, (UInt32)sizeof(uid)
            );
            CFRelease(uid);
        }
    }

    for (int i = 0; i < LEDE_AQ_NUM_BUFFERS; i++) {
        err = AudioQueueAllocateBuffer(aq->queue, LEDE_AQ_BUFFER_BYTES, &aq->buffers[i]);
        if (err != noErr || !aq->buffers[i]) {
            atomic_store_explicit(&aq->stopping, 1, memory_order_release);
            (void)AudioQueueDispose(aq->queue, true);
            pthread_mutex_destroy(&aq->cb_mu);
            free(aq);
            return NULL;
        }
        err = AudioQueueEnqueueBuffer(aq->queue, aq->buffers[i], 0, NULL);
        if (err != noErr) {
            atomic_store_explicit(&aq->stopping, 1, memory_order_release);
            (void)AudioQueueDispose(aq->queue, true);
            pthread_mutex_destroy(&aq->cb_mu);
            free(aq);
            return NULL;
        }
    }

    err = AudioQueueStart(aq->queue, NULL);
    if (err != noErr) {
        atomic_store_explicit(&aq->stopping, 1, memory_order_release);
        (void)AudioQueueStop(aq->queue, true);
        (void)AudioQueueDispose(aq->queue, true);
        pthread_mutex_lock(&aq->cb_mu);
        aq->user_ctx = NULL;
        pthread_mutex_unlock(&aq->cb_mu);
        pthread_mutex_destroy(&aq->cb_mu);
        free(aq);
        return NULL;
    }

    lede_macos_mic_is_on();
    return (void *)aq;
}

void lede_macos_audio_stop(void *handle) {
    LedeMacAudioQueue *aq = (LedeMacAudioQueue *)handle;
    if (!aq) return;
    atomic_store_explicit(&aq->stopping, 1, memory_order_release);
    if (aq->queue) {
        (void)AudioQueueStop(aq->queue, true);
        (void)AudioQueueDispose(aq->queue, true);
        aq->queue = NULL;
    }
    /* Establish happens-before barrier with any AudioQueue callback exit before freeing ctx. */
    pthread_mutex_lock(&aq->cb_mu);
    aq->user_ctx = NULL;
    pthread_mutex_unlock(&aq->cb_mu);
    pthread_mutex_destroy(&aq->cb_mu);
    free(aq);
}

/* ---- 3. Cached 4-Slot Native NSSound Earcons ---- */

/* NSSound opens the output device on every play (15 ms, over 100 ms the first time). All sound
   work runs on this one serial queue, so the main thread can show the HUD in the meantime. */
static NSSound *g_earcon_cache[4] = { nil, nil, nil, nil };

static dispatch_queue_t lede_earcon_queue(void) {
    static dispatch_queue_t queue;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        queue = dispatch_queue_create("app.bloodhush.earcons", dispatch_queue_attr_make_with_qos_class(
            DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INITIATED, 0));
    });
    return queue;
}

/* Queues the sound and returns at once. LEDE_OK means accepted, not yet audible. */
int32_t lede_macos_earcon_play(
    int32_t earcon_id,
    const uint8_t *wav_bytes,
    size_t wav_len,
    float volume
) {
    if (earcon_id < LEDE_EARCON_START || earcon_id > LEDE_EARCON_ERROR
        || !wav_bytes || wav_len < 44u || !isfinite(volume)) {
        return LEDE_ERR_INVALID_ARG;
    }
    float vol = volume;
    if (vol < 0.0f) vol = 0.0f;
    if (vol > 1.0f) vol = 1.0f;
    if (vol <= 0.001f) {
        return LEDE_OK;
    }

    int slot = earcon_id - 1;
    @autoreleasepool {
        NSData *data = [NSData dataWithBytes:wav_bytes length:wav_len];
        dispatch_async(lede_earcon_queue(), ^{
            NSSound *snd = g_earcon_cache[slot];
            if (!snd) {
                snd = [[NSSound alloc] initWithData:data];
                if (!snd) return;
                g_earcon_cache[slot] = snd;
            }
            [snd stop];
            [snd setVolume:vol];
            [snd play];
        });
    }
    return LEDE_OK;
}

void lede_macos_earcon_shutdown(void) {
    dispatch_sync(lede_earcon_queue(), ^{
        for (int i = 0; i < 4; i++) {
            [g_earcon_cache[i] stop];
            g_earcon_cache[i] = nil;
        }
    });
}

/* ---- 4. Streaming Media Decoder (ExtAudioFile + AVAssetReader Fallback) ---- */

typedef enum {
    LEDE_MAC_DEC_EXT_AUDIO = 1,
    LEDE_MAC_DEC_AV_ASSET  = 2
} LedeMacDecoderKind;

typedef struct {
    LedeMacDecoderKind kind;
    ExtAudioFileRef ext_file;
    CFTypeRef av_reader; /* retained AVAssetReader * */
    CFTypeRef av_output; /* retained AVAssetReaderTrackOutput * */
    float *residual;
    size_t residual_cap;
    size_t residual_head;
    size_t residual_len;
    bool eof;
} LedeMacMediaDecoder;

static bool lede_residual_append(LedeMacMediaDecoder *dec, const float *src, size_t n) {
    if (n == 0) return true;
    if (dec->residual_head > 0) {
        if (dec->residual_len > 0) {
            memmove(
                dec->residual,
                dec->residual + dec->residual_head,
                dec->residual_len * sizeof(float)
            );
        }
        dec->residual_head = 0;
    }
    if (dec->residual_len + n > dec->residual_cap) {
        size_t newCap = dec->residual_cap ? dec->residual_cap : 4096u;
        while (newCap < dec->residual_len + n) {
            if (newCap > SIZE_MAX / 2u) return false;
            newCap *= 2u;
        }
        float *grown = (float *)realloc(dec->residual, newCap * sizeof(float));
        if (!grown) return false;
        dec->residual = grown;
        dec->residual_cap = newCap;
    }
    float *dst = dec->residual + dec->residual_len;
    for (size_t i = 0; i < n; i++) {
        dst[i] = lede_sanitize_sample(src[i]);
    }
    dec->residual_len += n;
    return true;
}

static LedeMacMediaDecoder *lede_open_ext_audio(
    const char *path_utf8,
    uint64_t *duration_ms_out
) {
    CFURLRef url = CFURLCreateFromFileSystemRepresentation(
        kCFAllocatorDefault,
        (const UInt8 *)path_utf8,
        (CFIndex)strlen(path_utf8),
        false
    );
    if (!url) return NULL;

    ExtAudioFileRef extFile = NULL;
    OSStatus st = ExtAudioFileOpenURL(url, &extFile);
    CFRelease(url);
    if (st != noErr || !extFile) {
        return NULL;
    }

    AudioStreamBasicDescription fileFmt;
    memset(&fileFmt, 0, sizeof(fileFmt));
    UInt32 fmtSz = (UInt32)sizeof(fileFmt);
    if (ExtAudioFileGetProperty(
            extFile, kExtAudioFileProperty_FileDataFormat, &fmtSz, &fileFmt) != noErr
        || fileFmt.mChannelsPerFrame == 0
        || fileFmt.mSampleRate <= 0.0) {
        ExtAudioFileDispose(extFile);
        return NULL;
    }

    uint64_t durMs = 0;
    SInt64 fileFrames = 0;
    UInt32 lenSz = (UInt32)sizeof(fileFrames);
    if (ExtAudioFileGetProperty(
            extFile, kExtAudioFileProperty_FileLengthFrames, &lenSz, &fileFrames) == noErr
        && fileFrames > 0) {
        double secs = (double)fileFrames / fileFmt.mSampleRate;
        if (isfinite(secs) && secs > 0.0) {
            durMs = (uint64_t)(secs * 1000.0 + 0.5);
        }
    }

    AudioStreamBasicDescription clientFmt;
    memset(&clientFmt, 0, sizeof(clientFmt));
    clientFmt.mSampleRate       = 16000.0;
    clientFmt.mFormatID         = kAudioFormatLinearPCM;
    clientFmt.mFormatFlags      = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked;
    clientFmt.mFramesPerPacket  = 1;
    clientFmt.mChannelsPerFrame = 1;
    clientFmt.mBitsPerChannel   = 32;
    clientFmt.mBytesPerFrame    = 4;
    clientFmt.mBytesPerPacket   = 4;

    st = ExtAudioFileSetProperty(
        extFile,
        kExtAudioFileProperty_ClientDataFormat,
        (UInt32)sizeof(clientFmt),
        &clientFmt
    );
    if (st != noErr) {
        ExtAudioFileDispose(extFile);
        return NULL;
    }

    LedeMacMediaDecoder *dec = (LedeMacMediaDecoder *)calloc(1, sizeof(LedeMacMediaDecoder));
    if (!dec) {
        ExtAudioFileDispose(extFile);
        return NULL;
    }
    dec->kind = LEDE_MAC_DEC_EXT_AUDIO;
    dec->ext_file = extFile;
    if (duration_ms_out) *duration_ms_out = durMs;
    return dec;
}

static LedeMacMediaDecoder *lede_open_av_asset(
    const char *path_utf8,
    uint64_t *duration_ms_out,
    char *err,
    size_t err_len
) {
    @autoreleasepool {
        NSString *nsPath = [NSString stringWithUTF8String:path_utf8];
        if (!nsPath) {
            lede_mac_write_err("invalid UTF-8 media path", err, err_len);
            return NULL;
        }
        NSURL *nsUrl = [NSURL fileURLWithPath:nsPath];
        AVURLAsset *asset = [AVURLAsset URLAssetWithURL:nsUrl
                                                options:@{ AVURLAssetPreferPreciseDurationAndTimingKey: @NO }];
        if (!asset) {
            lede_mac_write_err("failed to open media asset", err, err_len);
            return NULL;
        }

        __block NSArray<AVAssetTrack *> *audioTracks = nil;
        __block NSError *tracksErr = nil;
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        [asset loadTracksWithMediaType:AVMediaTypeAudio
                     completionHandler:^(NSArray<AVAssetTrack *> *tracks, NSError *loadErr) {
            audioTracks = tracks;
            tracksErr = loadErr;
            dispatch_semaphore_signal(sem);
        }];
        dispatch_time_t deadline = dispatch_time(DISPATCH_TIME_NOW, 5LL * NSEC_PER_SEC);
        if (dispatch_semaphore_wait(sem, deadline) != 0) {
            lede_mac_write_err("timed out probing audio tracks", err, err_len);
            return NULL;
        }

        #pragma clang diagnostic push
        #pragma clang diagnostic ignored "-Wdeprecated-declarations"
        BOOL isProtected = asset.hasProtectedContent;
        CMTime assetDuration = asset.duration;
        #pragma clang diagnostic pop

        if (isProtected) {
            lede_mac_write_err("media file has DRM/protected content", err, err_len);
            return NULL;
        }
        if (!audioTracks || audioTracks.count == 0) {
            if (tracksErr && tracksErr.localizedDescription) {
                lede_mac_write_err(tracksErr.localizedDescription.UTF8String, err, err_len);
            } else {
                lede_mac_write_err("media file contains no audio tracks", err, err_len);
            }
            return NULL;
        }

        NSError *readerErr = nil;
        AVAssetReader *reader = [[AVAssetReader alloc] initWithAsset:asset error:&readerErr];
        if (!reader) {
            lede_mac_write_err(
                readerErr ? readerErr.localizedDescription.UTF8String : "AVAssetReader init failed",
                err,
                err_len
            );
            return NULL;
        }

        NSDictionary *outputSettings = @{
            AVFormatIDKey: @(kAudioFormatLinearPCM),
            AVSampleRateKey: @(16000.0),
            AVNumberOfChannelsKey: @(1),
            AVLinearPCMBitDepthKey: @(32),
            AVLinearPCMIsFloatKey: @YES,
            AVLinearPCMIsBigEndianKey: @NO,
            AVLinearPCMIsNonInterleaved: @NO
        };
        AVAssetReaderTrackOutput *output =
            [[AVAssetReaderTrackOutput alloc] initWithTrack:audioTracks[0]
                                             outputSettings:outputSettings];
        if (!output || ![reader canAddOutput:output]) {
            lede_mac_write_err("cannot attach AVAssetReader audio output", err, err_len);
            return NULL;
        }
        output.alwaysCopiesSampleData = NO;
        [reader addOutput:output];

        if (![reader startReading]) {
            lede_mac_write_err(
                reader.error ? reader.error.localizedDescription.UTF8String : "AVAssetReader startReading failed",
                err,
                err_len
            );
            return NULL;
        }

        uint64_t durMs = 0;
        if (CMTIME_IS_NUMERIC(assetDuration)) {
            double secs = CMTimeGetSeconds(assetDuration);
            if (isfinite(secs) && secs > 0.0) {
                durMs = (uint64_t)(secs * 1000.0 + 0.5);
            }
        }

        LedeMacMediaDecoder *dec = (LedeMacMediaDecoder *)calloc(1, sizeof(LedeMacMediaDecoder));
        if (!dec) {
            [reader cancelReading];
            lede_mac_write_err("out of memory allocating media decoder", err, err_len);
            return NULL;
        }
        dec->kind = LEDE_MAC_DEC_AV_ASSET;
        dec->av_reader = CFBridgingRetain(reader);
        dec->av_output = CFBridgingRetain(output);
        if (duration_ms_out) *duration_ms_out = durMs;
        return dec;
    }
}

void *lede_macos_media_open(
    const char *path_utf8,
    uint64_t *duration_ms_out,
    char *err,
    size_t err_len
) {
    if (duration_ms_out) *duration_ms_out = 0;
    if (!path_utf8 || path_utf8[0] == '\0') {
        lede_mac_write_err("null or empty media path", err, err_len);
        return NULL;
    }

    struct stat sb;
    if (stat(path_utf8, &sb) != 0) {
        lede_mac_write_err("cannot stat media file", err, err_len);
        return NULL;
    }
    if (!S_ISREG(sb.st_mode)) {
        lede_mac_write_err("media path is not a regular file", err, err_len);
        return NULL;
    }
    if (sb.st_size <= 0) {
        lede_mac_write_err("media file is empty (0 bytes)", err, err_len);
        return NULL;
    }

    LedeMacMediaDecoder *dec = lede_open_ext_audio(path_utf8, duration_ms_out);
    if (dec) {
        return (void *)dec;
    }
    return (void *)lede_open_av_asset(path_utf8, duration_ms_out, err, err_len);
}

int64_t lede_macos_media_read(
    void *decoder,
    float *pcm_out,
    size_t max_samples,
    char *err,
    size_t err_len
) {
    if (!decoder || !pcm_out || max_samples == 0) {
        lede_mac_write_err("invalid media read argument", err, err_len);
        return (int64_t)LEDE_ERR_INVALID_ARG;
    }
    LedeMacMediaDecoder *dec = (LedeMacMediaDecoder *)decoder;
    size_t totalOut = 0;

    if (dec->residual_len > 0) {
        size_t take = dec->residual_len < max_samples ? dec->residual_len : max_samples;
        memcpy(pcm_out, dec->residual + dec->residual_head, take * sizeof(float));
        dec->residual_head += take;
        dec->residual_len -= take;
        if (dec->residual_len == 0) {
            dec->residual_head = 0;
        }
        totalOut += take;
    }

    if (totalOut == max_samples || dec->eof) {
        return (int64_t)totalOut;
    }

    if (dec->kind == LEDE_MAC_DEC_EXT_AUDIO) {
        while (totalOut < max_samples && !dec->eof) {
            size_t rem = max_samples - totalOut;
            UInt32 want = (UInt32)(rem > 16384u ? 16384u : rem);
            AudioBufferList abl;
            abl.mNumberBuffers = 1;
            abl.mBuffers[0].mNumberChannels = 1;
            abl.mBuffers[0].mDataByteSize = want * (UInt32)sizeof(float);
            abl.mBuffers[0].mData = pcm_out + totalOut;

            UInt32 framesRead = want;
            OSStatus st = ExtAudioFileRead(dec->ext_file, &framesRead, &abl);
            if (st != noErr) {
                dec->eof = true;
                lede_mac_write_err("ExtAudioFileRead failed", err, err_len);
                return (int64_t)LEDE_ERR_CORRUPT;
            }
            if (framesRead == 0) {
                dec->eof = true;
                break;
            }
            for (UInt32 i = 0; i < framesRead; i++) {
                pcm_out[totalOut + i] = lede_sanitize_sample(pcm_out[totalOut + i]);
            }
            totalOut += (size_t)framesRead;
        }
        return (int64_t)totalOut;
    }

    /* AVAssetReader streaming path with residual float buffer */
    @autoreleasepool {
        AVAssetReader *reader = (__bridge AVAssetReader *)dec->av_reader;
        AVAssetReaderTrackOutput *output = (__bridge AVAssetReaderTrackOutput *)dec->av_output;

        while (totalOut < max_samples && !dec->eof) {
            CMSampleBufferRef sbuf = [output copyNextSampleBuffer];
            if (!sbuf) {
                AVAssetReaderStatus status = reader.status;
                dec->eof = true;
                if (status == AVAssetReaderStatusCompleted) {
                    break;
                }
                const char *msg = (reader.error && reader.error.localizedDescription)
                    ? reader.error.localizedDescription.UTF8String
                    : "AVAssetReader failed before EOF";
                lede_mac_write_err(msg, err, err_len);
                return (int64_t)LEDE_ERR_CORRUPT;
            }

            CMBlockBufferRef blockBuf = CMSampleBufferGetDataBuffer(sbuf);
            if (blockBuf) {
                size_t totalBytes = CMBlockBufferGetDataLength(blockBuf);
                size_t nFloats = totalBytes / sizeof(float);
                if (nFloats > 0) {
                    float stackBuf[4096];
                    float *tmp = (nFloats <= 4096u)
                        ? stackBuf
                        : (float *)malloc(nFloats * sizeof(float));
                    if (!tmp) {
                        CFRelease(sbuf);
                        lede_mac_write_err("out of memory copying audio sample buffer", err, err_len);
                        return (int64_t)LEDE_ERR_INTERNAL;
                    }
                    OSStatus cst = CMBlockBufferCopyDataBytes(
                        blockBuf, 0, nFloats * sizeof(float), tmp
                    );
                    if (cst != kCMBlockBufferNoErr) {
                        if (tmp != stackBuf) free(tmp);
                        CFRelease(sbuf);
                        dec->eof = true;
                        lede_mac_write_err("CMBlockBufferCopyDataBytes failed", err, err_len);
                        return (int64_t)LEDE_ERR_CORRUPT;
                    }

                    size_t space = max_samples - totalOut;
                    size_t direct = nFloats < space ? nFloats : space;
                    for (size_t i = 0; i < direct; i++) {
                        pcm_out[totalOut + i] = lede_sanitize_sample(tmp[i]);
                    }
                    totalOut += direct;

                    if (nFloats > direct) {
                        if (!lede_residual_append(dec, tmp + direct, nFloats - direct)) {
                            if (tmp != stackBuf) free(tmp);
                            CFRelease(sbuf);
                            lede_mac_write_err("out of memory growing residual buffer", err, err_len);
                            return (int64_t)LEDE_ERR_INTERNAL;
                        }
                    }
                    if (tmp != stackBuf) free(tmp);
                }
            }
            CFRelease(sbuf);
        }
    }

    return (int64_t)totalOut;
}

void lede_macos_media_close(void *decoder) {
    if (!decoder) return;
    LedeMacMediaDecoder *dec = (LedeMacMediaDecoder *)decoder;
    if (dec->ext_file) {
        ExtAudioFileDispose(dec->ext_file);
        dec->ext_file = NULL;
    }
    if (dec->av_reader) {
        @autoreleasepool {
            AVAssetReader *reader = (AVAssetReader *)CFBridgingRelease(dec->av_reader);
            dec->av_reader = NULL;
            if (reader) {
                [reader cancelReading];
            }
        }
    }
    if (dec->av_output) {
        @autoreleasepool {
            (void)CFBridgingRelease(dec->av_output);
            dec->av_output = NULL;
        }
    }
    free(dec->residual);
    dec->residual = NULL;
    free(dec);
}
