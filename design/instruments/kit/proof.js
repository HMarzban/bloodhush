/* Proof: a rack of drilled holes, one for every test and for every thing nobody has tried. A test that passes is a grey bead in its hole,
   a ring is a hole with nothing in it, a crossed ring is known to fail. Needs ink.js. Exposes window.Proof(host).
   The rows between the two marks are made by tools/proof.py: part, state (1 passes, 0 nobody tried, 2 fails), what it says, more,
   language (B Blood, R Rust, s with stand-ins, m Mac only; for the others its place in the list under the picture), the test's own name, where it stands. */
window.Proof = (host) => {
  /* data */
  const VERSION = "1.1.1", PARTS = ["key", "not a Mac", "locks", "typing", "window", "files", "hearing", "languages"];
  const ROWS = [
    [0,1,"your key, your profiles and your texts survive being saved and read again.","","B","KeyBinding, ConflictReport, ContextProfile, ModelPack, TranscriptRecord round-trip","packages/core_protocol/src/protocol_tests.blood#L47"],
    [0,1,"a short tap starts listening, and the next tap ends it.","","B","Hybrid Smart: short tap promotes to hands-free toggle, second tap commits","packages/core_shortcuts/src/shortcuts_tests.blood#L3"],
    [0,1,"hold the key and talk. it stops the moment you let go.","","B","Hybrid Smart: hold >= 220ms commits immediately on release (PTT)","packages/core_shortcuts/src/shortcuts_tests.blood#L23"],
    [0,1,"a touch shorter than 120 milliseconds is ignored.","","B","Hold-to-Talk debounces phantom tap < 120ms and commits real hold","packages/core_shortcuts/src/shortcuts_tests.blood#L33"],
    [0,1,"two taps within 320 milliseconds start it, unless another key comes between.","","B","Double-Tap Modifier activates within 320ms and aborts on intervening key","packages/core_shortcuts/src/shortcuts_tests.blood#L56"],
    [0,1,"several keys at once work, escape cancels, enter sends.","","B","Chord action firing, capture suspension, and Escape/Enter contextual behavior","packages/core_shortcuts/src/shortcuts_tests.blood#L91"],
    [0,1,"it warns you when the system already owns the key you picked.","","B","The keys of each system are blocked or warned about","packages/core_shortcuts/src/shortcuts_tests.blood#L115"],
    [0,1,"all 11 actions have a key from the start, on every system, and no key has two.","","B","Every platform starts with the same 11 actions, on keys without a conflict and not used twice","packages/core_shortcuts/src/shortcuts_tests.blood#L160"],
    [0,1,"a letter you need for writing cannot become the key.","","B","A key for writing is no shortcut, alone or with Shift","packages/core_shortcuts/src/shortcuts_tests.blood#L253"],
    [0,1,"one key, one job. it says which job has it.","","B","One key belongs to one action, and the report names it","packages/core_shortcuts/src/shortcuts_tests.blood#L267"],
    [0,1,"another key for cancel or send: the new one works, the old one stops working.","","B","Cancel and Commit & Return listen to the key that was chosen, and no longer to Esc and Enter","packages/core_shortcuts/src/shortcuts_tests.blood#L286"],
    [0,1,"cancel and send refuse a key that would write something into your text.","","B","Cancel and Commit & Return take no key that the app in front would write, and none that Dictate ends first","packages/core_shortcuts/src/shortcuts_tests.blood#L312"],
    [0,1,"such a key from an older version goes back to escape.","","B","a key for Cancel that would write into somebody's text goes back to Esc, and one that fits stays","packages/core_store/src/store_tests.blood#L795"],
    [0,1,"a Mac says \"61\". the app knows that this is the right option key.","","B","macOS hardware keycode and modifier flag translation","packages/host_ffi/src/host_ffi_tests.blood#L70"],
    [0,1,"pressing a modifier on a Mac counts once, not twice.","","B","macOS keycodes and single-bit FLAGS events translate to one canonical event","packages/host_ffi/src/keys_tests.blood#L7"],
    [0,1,"several modifiers pressed at once are told apart, always in the same order.","","B","FLAGS event with several changed modifier bits yields one event per bit in stable order","packages/host_ffi/src/keys_tests.blood#L38"],
    [0,1,"the whole way: key, sound, words, cleaning, pasting, history.","","Bs","Smart shortcut -> active-app Code profile -> transcribe -> cleanup -> inject -> history search & export","packages/lede_core/src/controller_tests.blood#L39"],
    [0,1,"one key goes through your profiles, and the display says which one is on.","","Bs","The key for Switch Profile goes through the profiles and back to the automatic one, and the display says which","packages/lede_core/src/controller_tests.blood#L564"],
    [0,1,"started with the mouse, it can still be stopped with one key.","","Bs","UI/tray dictation.start enters HandsFreeListening so Escape cancels and primary hotkey commits in one press","packages/lede_core/src/controller_tests.blood#L595"],
    [0,1,"allow the key in system settings, and it works without a restart.","","Bs","Live permission auto-detection emits permissions.changed and re-registers hotkeys without restart","packages/lede_core/src/controller_tests.blood#L646"],
    [0,1,"the command key asks for a rewrite once, then forgets about it.","","Bs","dictate.command hotkey triggers one-shot Local Rewrite and resets on commit or cancel","packages/lede_core/src/controller_tests.blood#L1259"],
    [0,1,"unlock the screen, and the first press works.","","Bs","Keys that were held when the screen was locked count no more, and the first press after it works","packages/lede_core/src/controller_tests.blood#L2324"],
    [0,1,"the key did not start it? you are told why.","","Bs","A start by key that fails shows its reason: in the display, or in the Studio when there is none","packages/lede_core/src/controller_tests.blood#L2355"],
    [0,1,"on macOS 27.3 you may allow it in some apps only. it understands that, and stops asking.","","Bs","Choose Apps counts as a permission: the listener for the key starts and macOS is not asked again and again","packages/lede_core/src/controller_tests.blood#L2502"],
    [0,1,"a permission that arrives while you talk does not make it miss your finger leaving the key.","","Bs","A permission that comes while the key is held does not start the listener anew before the dictation ends","packages/lede_core/src/controller_tests.blood#L2527"],
    [0,1,"let go and press again at once: both texts arrive, in order.","","Bs","The key pressed again right after letting go: both texts arrive, in order","packages/lede_core/src/controller_tests.blood#L2650"],
    [0,1,"the same with the whole app behind it: a wrong key is not saved.","","Bs","A key that writes, or that another action has, is not saved","packages/lede_core/src/controller_tests.blood#L2973"],
    [0,0,"a keyboard that is not American","on Linux we switched the layout of a virtual one. nobody has typed on a real one.","2"],
    [1,1,"it understands the folders of Windows, whichever way the slash leans.","","B","Files and folders by the rules of Windows: drives, shares, both slashes","packages/core_protocol/src/paths_tests.blood#L3"],
    [1,1,"on Linux and on a Mac, a backslash in a name is just a letter.","","B","Files and folders on macOS and Linux, where a backslash is a letter like any other","packages/core_protocol/src/paths_tests.blood#L19"],
    [1,1,"right Alt writes @ and € on many keyboards. outside the Mac it is never the key from the start.","","B","Right Alt is AltGr on many keyboards: never a default outside macOS, and always a warning","packages/core_shortcuts/src/shortcuts_tests.blood#L150"],
    [1,1,"press right Ctrl and C to copy, and the dictation it began is dropped.","","B","Right Ctrl held for a shortcut of an app starts no dictation that stays","packages/core_shortcuts/src/shortcuts_tests.blood#L178"],
    [1,1,"where the Linux desktop hands over the key, you can hold it or tap it, as on a Mac.","","B","The desktop's key: hold to talk, or tap to go on and tap to stop","packages/core_shortcuts/src/shortcuts_tests.blood#L193"],
    [1,1,"the desktop forgets to say that you let go? the next press ends the recording.","","B","An up of the desktop's key that never comes: the next press ends the recording, and holding it starts nothing","packages/core_shortcuts/src/shortcuts_tests.blood#L212"],
    [1,1,"the desktop takes the key away in the middle of a sentence, and the sentence is kept.","","B","The desktop's key keeps hold only and press only, and nothing is lost when the desktop takes it back","packages/core_shortcuts/src/shortcuts_tests.blood#L227"],
    [1,1,"old settings get a key that works on Linux and Windows. one you chose yourself stays.","","B","Linux and Windows settings of 1.0.1 get keys that work there, and what a person chose stays","packages/core_store/src/store_tests.blood#L502"],
    [1,1,"coming from 1.0.1 on Linux, you are told once that there is a key now.","","B","Who comes from 1.0.1 on Linux or Windows is told of the key once, and nobody else","packages/core_store/src/store_tests.blood#L522"],
    [1,1,"no clear answer about the key counts as no.","","B","Who hears the key: every native code has its meaning, and a failed answer means nobody","packages/host_ffi/src/host_ffi_tests.blood#L228"],
    [1,1,"the key numbers of Windows get the right names.","","B","Win32 virtual-key codes map to canonical DOM names","packages/host_ffi/src/keys_tests.blood#L82"],
    [1,1,"the letter of a shortcut does not land in your text.","","B","chords with Ctrl, Alt or Win are held back on Windows and X11, and nothing else","packages/host_ffi/src/keys_tests.blood#L127"],
    [1,1,"another program has the shortcut already? it says so.","","B","a chord that another program has is told by its action","packages/host_ffi/src/keys_tests.blood#L150"],
    [1,1,"the key numbers of Linux get the right names.","","B","Linux evdev and X11 keycodes map to canonical DOM names","packages/host_ffi/src/keys_tests.blood#L164"],
    [1,1,"every key of a full keyboard has a name, on Linux and Windows.","","B","No key of a full keyboard is without the name the page records, on Linux and Windows","packages/host_ffi/src/keys_tests.blood#L204"],
    [1,1,"on Windows it finds its own window, also on another drive.","","B","On Windows the pages are looked for beside the program too","packages/lede_app/src/cli_tests.blood#L135"],
    [1,1,"you can start, stop and quit it with a command.","","B","--toggle and --quit are commands for the running app","packages/lede_app/src/cli_tests.blood#L409"],
    [1,1,"no window possible? it says what to do, and does not send you to a browser.","","B","Without a window the message says what to do and names no browser","packages/lede_app/src/cli_tests.blood#L417"],
    [1,1,"the Linux desktop asks late? the page shows it at once.","","Bs","Linux: a question the desktop has only after the start reaches the page at once, without a timer and without new keys","packages/lede_core/src/controller_tests.blood#L710"],
    [1,1,"the page knows who hears the key, and hears it when that changes.","","Bs","The host says who hears the key, and the page is told when that changes","packages/lede_core/src/controller_tests.blood#L2580"],
    [1,1,"the same with the whole app behind it: the key is gone, the text is there.","","Bs","The desktop's key records while it is held, and a key that is taken back ends the recording with its text","packages/lede_core/src/controller_tests.blood#L2621"],
    [1,1,"on Linux with X11 the app hears the Super key that the page never gets.","","Bs","X11: while a shortcut is recorded the app listens itself, because the page never gets Super","packages/lede_core/src/controller_tests.blood#L2995"],
    [1,1,"news about the key stays until you have read it.","","Bs","The page is told whose key another program has, and the news of the key until it is read","packages/lede_core/src/controller_tests.blood#L3011"],
    [1,2,"Windows warns you, once.","the file is not signed. the steps are below.","3"],
    [1,2,"Linux and Windows: recordings.","wav only.","4"],
    [1,2,"Linux with Wayland: some terminals.","foot does not tell anybody that it is in front. the text waits on the clipboard, and Ctrl+Shift+V brings it.",""],
    [1,2,"Linux with i3lock or swaylock.","they tell nobody that the screen is locked, so a dictation goes on behind it.",""],
    [1,2,"Linux: after you remove it.","GNOME keeps the key, and the key does nothing. the guide says where to delete it.",""],
    [1,2,"Linux: the icon.","GNOME on Debian and Fedora shows none without an extension. open the app again, and its window comes back.",""],
    [1,2,"Linux with Wayland, enlarged to 125%.","the letters are a little soft.",""],
    [1,2,"Windows: apps that run as administrator.","Windows lets nobody type there. the text waits on the clipboard.",""],
    [1,0,"Linux or Windows on a real computer","both ran in virtual ones, with a microphone made of software.","1"],
    [1,0,"Linux with Plasma 6, Cinnamon or Sway.","tried with GNOME, Plasma 5 and Xfce.",""],
    [1,0,"the desktops of Ubuntu 22.04 and Debian 12.","a test starts the app there, without a desktop.",""],
    [1,0,"Windows 10.","tried on Windows 11.",""],
    [1,0,"two screens on Linux.","on Windows two virtual ones worked.",""],
    [2,1,"24 disguised addresses, and only those of your own machine pass.","","B","is_loopback_http_url enforces strict http:// ASCII loopback grammar across 24 vectors","packages/core_protocol/src/protocol_tests.blood#L204"],
    [2,1,"the check-up works without starting the app.","","B","doctor_host_snapshot succeeds ctx-free without init_shim","packages/host_ffi/src/host_ffi_tests.blood#L219"],
    [2,1,"it shows only its own pages, not those of the folder it was started in.","","B","The pages come from the place of the program, never from the folder it is started in","packages/lede_app/src/cli_tests.blood#L84"],
    [2,1,"the check-up reports \"fine\", \"hm\" or \"broken\" in a way a script can read.","","B","CLI --doctor parser handles plain/json/invalid flags and exit codes 0/1/2","packages/lede_app/src/cli_tests.blood#L159"],
    [2,1,"the check-up writes nothing and does not print your name.","","B","CLI --doctor is strictly zero-write, zero-PII, home-redacted, and 7-bit ASCII","packages/lede_app/src/cli_tests.blood#L232"],
    [2,1,"text for the rewriter cannot be sent to another computer.","","Bs","W2-B1.6: loopback rewrite fence, 14-route ui.openStudio allowlist, restore clamp 50..=5000 & system.setLaunchAtLogin","packages/lede_core/src/controller_tests.blood#L1662"],
    [2,1,"lock the screen, and the microphone goes off. your words wait in the history.","","Bs","When the screen is locked, a dictation goes to History and into no app, and a meeting goes on","packages/lede_core/src/controller_tests.blood#L2286"],
    [2,1,"an address with invisible characters in it is refused.","","R","download_url_rejects_port_zero_and_control_bytes","native/host/src/download.rs#L427"],
    [2,1,"no network and a full disk are told apart.","","R","a_failed_download_says_why","native/host/src/download.rs#L465"],
    [2,1,"a stranger is refused, and gets to hear it.","","R","a_refusal_arrives_even_when_the_body_comes_late","native/host/src/http_bridge.rs#L1517"],
    [2,1,"on Linux it asks who is calling. somebody else on the same computer gets nothing.","","R","the_owner_of_a_connection_is_read_from_the_socket_table","native/host/src/http_bridge.rs#L1539"],
    [2,1,"a web page that pretends to be the app is turned away.","","R","http_bridge_enforces_host_duplicate_headers_transfer_encoding_and_security_headers","native/host/src/http_bridge.rs#L1622"],
    [2,1,"another website cannot hand it a file.","","R","http_bridge_upload_rejects_null_origin_bad_sec_fetch_site_and_missing_upload_header","native/host/src/http_bridge.rs#L1708"],
    [2,1,"too big, too many, or not sound: refused. file names in other scripts are fine too.","","R","http_bridge_upload_enforces_413_415_429_persian_filename_and_0600_perms","native/host/src/http_bridge.rs#L1773"],
    [2,1,"a transfer that breaks off leaves nothing behind.","","R","http_bridge_upload_partial_disconnect_leaves_zero_temp_files","native/host/src/http_bridge.rs#L1886"],
    [2,1,"when it stops, it cleans up its own files and no others.","","R","http_bridge_stop_mid_upload_drains_cleanly_and_cleanup_upload_only_deletes_owned","native/host/src/http_bridge.rs#L1931"],
    [2,1,"a message that is far too long is refused.","","R","http_bridge_rpc_oversize_413_and_upload_filename_traversal_sanitization","native/host/src/http_bridge.rs#L2006"],
    [2,1,"the folder for your recordings is closed to other users.","","R","verify_private_dir_rejects_symlink_and_enforces_0700_mode","native/host/src/http_bridge.rs#L2053"],
    [2,1,"it asks macOS whether you are typing into a password field.","","Rm","macos_codesign_login_item_and_active_app_json_include_secure_input","native/host/src/http_bridge.rs#L2096"],
    [2,1,"a display that only sleeps is not a locked one.","","R","a_display_that_only_sleeps_is_not_locked","native/host/src/paste_policy.rs#L78"],
    [2,1,"34 more, checked by the other half of the program.","","R","url_validation_matches_shared_34_vector_contract","native/host/src/rewrite.rs#L738"],
    [2,1,"the checksum of a file on disk comes out right.","","R","sha256_file_matches_known_digest","native/host/src/shim.rs#L1516"],
    [2,1,"a stranger's request is refused.","","R","http_bridge_rejects_cross_origin_and_allows_same_origin","native/host/src/shim.rs#L1534"],
    [2,1,"a download may not be sent on to an address that is not encrypted.","","R","download_rejects_evil_hosts_and_https_downgrade_redirects","native/host/src/shim.rs#L1649"],
    [2,1,"it hands your browser addresses of your own computer, and no others.","","R","open_url_validates_strict_local_urls_and_rejects_injection","native/host/src/shim.rs#L1766"],
    [2,1,"an address cannot smuggle in a command.","","R","open_url_rejects_cmd_metachars","native/host/src/shim.rs#L1808"],
    [2,1,"the check-up can see permissions and microphones before the app has started.","","R","ctx_null_doctor_shims_safe","native/host/src/shim.rs#L1909"],
    [2,0,"somebody from outside.","the locks were tested by the people who built them.",""],
    [2,0,"a day on the wire.","the code sends nothing. nobody has watched the cable to see it not happen.",""],
    [3,1,"code, chat, mail, terminal: it knows which one is in front.","","B","Default 6 profiles match macOS bundle IDs, Win exe, Linux WM_CLASS, titles, and pins","packages/core_context/src/context_tests.blood#L3"],
    [3,1,"\"um\" goes. the umbrella stays.","","B","Post-processor removes fillers safely without corrupting real words","packages/core_context/src/context_tests.blood#L20"],
    [3,1,"\"on Friday, no, on Thursday\" ends on Thursday.","","B","Post-processor handles self-correction, spoken commands, dictionary, and snippets","packages/core_context/src/context_tests.blood#L36"],
    [3,1,"in code the quotes stay straight and no full stop is added.","","B","Code/Terminal ASCII quotes & no-trailing-period vs Raw verbatim passthrough","packages/core_context/src/context_tests.blood#L109"],
    [3,1,"your own words are replaced in right-to-left text too, but not inside other words.","","B","Dictionary replaces a Persian term next to ZWNJ and Persian comma but not inside a word","packages/core_context/src/context_tests.blood#L169"],
    [3,1,"in Chinese and Japanese it knows where a word ends.","","B","Whole-word matching treats CJK punctuation and ideographs as boundaries","packages/core_context/src/context_tests.blood#L188"],
    [3,1,"curly quotes do not hide a word from your dictionary.","","B","Whole-word matching accepts curly quotes and NBSP as boundaries","packages/core_context/src/context_tests.blood#L196"],
    [3,1,"a letter is never cut in half.","","B","replace_phrase and word boundaries never slice inside multi-byte chars","packages/core_context/src/context_tests.blood#L213"],
    [3,1,"say \"question mark\", and it writes one only if you asked for that.","","B","Spoken punctuation is gated behind spoken_punctuation_enabled while newline commands stay active","packages/core_context/src/context_tests.blood#L248"],
    [3,1,"a long text gets paragraphs. those it already has are kept.","","B","auto_paragraph splits long multi-sentence prose while preserving TinyPAR paragraphs","packages/core_context/src/context_tests.blood#L295"],
    [3,1,"right-to-left text keeps its own spaces and commas.","","B","Persian/Arabic spacing, ZWNJ preservation, localized line commands, and self-correction","packages/core_context/src/context_tests.blood#L331"],
    [3,1,"the engine gets the right names for the app you are in.","","B","build_tinyasr_context_phrases caps, deduplicates, and scopes by profile","packages/core_context/src/context_tests.blood#L385"],
    [3,1,"your dictionary is still there tomorrow.","","B","Dictionary and Voice Snippet CRUD persists across reopens","packages/core_store/src/store_tests.blood#L114"],
    [3,1,"when the text waits on the clipboard, it tells you which keys to press.","","B","Notices after dictating name the keys of this system","packages/host_ffi/src/host_ffi_tests.blood#L20"],
    [3,1,"if it may not paste, it copies, and says so.","","Bs","Clipboard-only fallback emits visible notice and never drops transcript","packages/lede_core/src/controller_tests.blood#L120"],
    [3,1,"your old clipboard comes back after the paste.","","Bs","clipboardRestoreMs (default 300) reaches inject_text; profile.upsert keeps omitted window/rewrite keys","packages/lede_core/src/controller_tests.blood#L536"],
    [3,1,"if the rewriter does not answer, you get your own words.","","Bs","Local Rewrite enabled transforms committed cleanedText while preserving rawText, and falls back when offline","packages/lede_core/src/controller_tests.blood#L1173"],
    [3,1,"the test button tells you whether the rewriter answers.","","Bs","rewrite.test RPC returns ok:true with reply on success and ok:false with error on failure","packages/lede_core/src/controller_tests.blood#L1225"],
    [3,1,"change to another app while it rewrites, and nothing is typed into the wrong one.","","Bs","W2-B1.3: non-blocking PendingRewrite (Cleaning, Escape/dictation.cancel, focus-drift downgrade), SecureInput & shutdown","packages/lede_core/src/controller_tests.blood#L1479"],
    [3,1,"the button for the last text says so when it could only copy.","","Bs","Paste Last says so when the text only went to the clipboard","packages/lede_core/src/controller_tests.blood#L2049"],
    [3,1,"it never says \"copied\" when nothing was copied.","","Bs","A failed copy is never called copied, and the text stays in the page and in history","packages/lede_core/src/controller_tests.blood#L2402"],
    [3,1,"no display on the screen? then the menu bar gets a sign when a text was only copied.","","Bs","In the Menu Bar style a text that was only copied puts a sign in the menu bar, and the next dictation clears it","packages/lede_core/src/controller_tests.blood#L2559"],
    [3,1,"a text that had to wait does not land in the wrong app.","","Bs","A text that had to wait goes into no other app, and what was only copied is copied together","packages/lede_core/src/controller_tests.blood#L2696"],
    [3,1,"talk on while the last text is being rewritten, and neither is lost.","","Bs","A new recording while the text before is still rewritten loses neither","packages/lede_core/src/controller_tests.blood#L2736"],
    [3,1,"everywhere, here, elsewhere, nowhere: it knows the four answers a Mac can give.","","R","the_four_states_of_choose_apps","native/host/src/paste_policy.rs#L92"],
    [3,1,"it says \"granted\" only when it may paste everywhere.","","R","granted_means_every_app","native/host/src/paste_policy.rs#L101"],
    [3,1,"two dictations in a row get a space between them. Japanese gets none.","","R","a_space_only_where_two_words_would_stick_together","native/host/src/paste_policy.rs#L108"],
    [3,1,"take the permission away, and it notices. macOS has a second question whose answer is stale. it does not ask that one.","","Rm","nobody_asks_the_post_event_check","native/host/src/platform/macos.rs#L327"],
    [3,1,"with Finder in front nothing is pasted, unless a name is being written there.","","Rm","no_key_is_pressed_in_finder_without_a_text_field","native/host/src/platform/macos.rs#L335"],
    [3,1,"the rewriter works in the background and can be cancelled.","","R","rewrite_worker_async_nonblocking_cancel_and_lossless_buf_too_small_retry","native/host/src/rewrite.rs#L806"],
    [3,1,"other scripts, emoji and quotes come back from the rewriter unharmed.","","R","rewrite_text_succeeds_with_escaped_utf8_persian_and_rejects_remote_and_errors","native/host/src/rewrite.rs#L924"],
    [3,1,"it does not paste while you are pressing a key.","","R","a_press_that_nobody_has_read_makes_the_paste_wait","native/host/src/shim.rs#L1835"],
    [3,1,"asked to type nothing, it types nothing and says why.","","R","inject_text_keep_clipboard_and_null_safe","native/host/src/shim.rs#L1861"],
    [3,1,"it asks again which app is in front instead of remembering.","","R","active_app_gen_cache_and_force_refresh","native/host/src/shim.rs#L1966"],
    [3,0,"a real language model as the rewriter.","in the tests a few lines of code answer in its place.",""],
    [4,1,"all six displays keep their names.","","B","UiPreferences round-trips all 6 live presets and wire names","packages/core_protocol/src/protocol_tests.blood#L3"],
    [4,1,"the first picture of the app is complete.","","B","AppStateSnapshot initial platform permissions and JSON round-trip","packages/core_protocol/src/protocol_tests.blood#L37"],
    [4,1,"window and core speak the same language.","","B","JSON-RPC 2.0 request, response, and notification envelopes","packages/core_protocol/src/protocol_tests.blood#L140"],
    [4,1,"it knows which system it is on.","","B","platform_from_id maps all 4 native platform IDs accurately","packages/host_ffi/src/host_ffi_tests.blood#L36"],
    [4,1,"a message for the display does not go to the window.","","B","webview_target_for_payload routes spectrum, studio, hud, and broadcast payloads","packages/host_ffi/src/host_ffi_tests.blood#L197"],
    [4,1,"open it twice, and only one of them may stay.","","B","Single-instance try_lock_path enforces contention and allows re-acquisition after release on SystemFs","packages/lede_app/src/cli_tests.blood#L394"],
    [4,1,"your texts moved along when the app changed its name. once.","","B","First start under the new name moves the old data folder once, and never over a new one","packages/lede_app/src/cli_tests.blood#L428"],
    [4,1,"quit from the menu bar or with cmd+Q: your words are saved first.","","Bs","Quit from the menu bar and Cmd+Q save the running dictation before the app ends","packages/lede_app/src/cli_tests.blood#L523"],
    [4,1,"log out in the middle of a sentence, and the words are kept.","","Bs","A log-out saves the dictation, ends at once and opens no window, also while a recording is transcribed","packages/lede_app/src/cli_tests.blood#L540"],
    [4,1,"the icon, the key of the desktop and a second start all reach the same dictation.","","Bs","The commands of the tray, the desktop's shortcut and a second start reach the dictation","packages/lede_app/src/cli_tests.blood#L561"],
    [4,1,"a frozen app is not taken for a closed one.","","B","A frozen app is not the same as none","packages/lede_app/src/cli_tests.blood#L600"],
    [4,1,"open it twice in a hurry, and the second one waits for the first.","","B","A second start waits for an app that is just starting, and not for a system without this way","packages/lede_app/src/cli_tests.blood#L605"],
    [4,1,"help lists only what works on your system.","","B","--help on the Mac names no command that does not work there","packages/lede_app/src/cli_tests.blood#L619"],
    [4,1,"settings, files, microphone: every request gets an answer, and nonsense gets an error.","","Bs","Full RPC command coverage: snapshot, capture/validate/save shortcut, file queue, permissions, mic, onboarding, errors","packages/lede_core/src/controller_tests.blood#L194"],
    [4,1,"the buttons lead to the right page of system settings.","","Bs","permissions.openSettings forwards kind to DesktopHost and returns ok:true","packages/lede_core/src/controller_tests.blood#L741"],
    [4,1,"the display comes when you talk and leaves when you are done.","","Bs","ui.showHud toggles native HUD and dictation auto-shows/hides (respecting stealth preset)","packages/lede_core/src/controller_tests.blood#L752"],
    [4,1,"drag, zoom, minimise and close reach the window.","","Bs","window.action forwards drag/zoom/minimize/close to DesktopHost and rejects unknown actions","packages/lede_core/src/controller_tests.blood#L929"],
    [4,1,"the theme you chose is still there tomorrow.","","Bs","ui.setPreferences persists blood and cyberpunk custom themes across reopen","packages/lede_core/src/controller_tests.blood#L1013"],
    [4,1,"click wildly through all six displays, and the last one wins.","","Bs","Rapid random preset switches through Stealth restore visible HUD and guard geometry","packages/lede_core/src/controller_tests.blood#L1080"],
    [4,1,"a hidden display comes back as the one you had.","","Bs","ui.showHud while in Stealth restores last visual preset and broadcasts ui.hud_visibility_changed","packages/lede_core/src/controller_tests.blood#L1117"],
    [4,1,"a display you made yourself is saved.","","Bs","ui.setCustomHud and rewrite.setConfig clamp, broadcast, and persist across reopen","packages/lede_core/src/controller_tests.blood#L1145"],
    [4,1,"escape closes the open list first. only the next one cancels.","","Bs","Esc closes an open list of the display first, and cancels the dictation only after that","packages/lede_core/src/controller_tests.blood#L1647"],
    [4,1,"\"launch at login\" shows what the system says, not what we wish.","","Bs","the login switch shows what the system says, and nothing turns the item on again","packages/lede_core/src/controller_tests.blood#L1738"],
    [4,1,"the window opens before the system has answered all questions.","","Bs","open answers without system services; the first RPC sees the real permissions and app, and the microphones come after it","packages/lede_core/src/controller_tests.blood#L1911"],
    [4,1,"come back from system settings, and it looks at once.","","Bs","permissions.openSettings/request reset backoff and permissions.refresh updates immediately","packages/lede_core/src/controller_tests.blood#L1990"],
    [4,1,"the quit button really quits.","","Bs","app.quit answers and asks the main loop to end","packages/lede_core/src/controller_tests.blood#L2081"],
    [4,1,"when the last text cannot be saved, it stays open and shows it. once.","","Bs","The app stays open when the last dictation cannot be saved, and quits the next time","packages/lede_core/src/controller_tests.blood#L2165"],
    [4,1,"a double click on quit counts as one.","","Bs","A double click on Quit and a held Cmd+Q are one Quit: the text that is not saved stays, and it is said once","packages/lede_core/src/controller_tests.blood#L2191"],
    [4,1,"a recording is still being written down? it says so before it quits.","","Bs","Quit says once that a recording is still being transcribed, and the second Quit ends it","packages/lede_core/src/controller_tests.blood#L2211"],
    [4,1,"quit during a recording, and the dictation is kept.","","Bs","Outside the Mac, Quit saves the running dictation even when it refuses because of a recording","packages/lede_core/src/controller_tests.blood#L2234"],
    [4,1,"the computer shuts down: what was said so far is in the history.","","Bs","When the system ends the app, the dictation and the unfinished recordings are in History, and nobody is asked","packages/lede_core/src/controller_tests.blood#L2253"],
    [4,1,"while a file dialog is open, the window waits for it.","","Bs","Both pages hear that a file dialog is open, and that it has closed","packages/lede_core/src/controller_tests.blood#L2389"],
    [4,1,"the window shows how long you talked, not a guess.","","Bs","The page hears how long a dictation was and whether a text was ever pasted","packages/lede_core/src/controller_tests.blood#L2480"],
    [4,1,"errors come in plain words.","","Bs","What goes wrong is said in plain words, never with the program's own names","packages/lede_core/src/controller_tests.blood#L2848"],
    [4,1,"settings that were lost are told, until you have read it.","","Bs","settings that were lost are told until the person has read it","packages/lede_core/src/controller_tests.blood#L2900"],
    [4,1,"choose another display, and the notch goes.","","Bs","the display that came with the notch goes with it, and one that was asked for stays","packages/lede_core/src/controller_tests.blood#L2931"],
    [4,1,"twenty old tabs do not lock out the new one.","","R","closed_event_streams_free_their_places","native/host/src/http_bridge.rs#L1556"],
    [4,1,"drop a recording on any page of the window.","","Rm","a_file_can_be_dropped_on_every_page","native/host/src/platform/macos.rs#L360"],
    [4,1,"the floating display takes the keyboard only while you search in it.","","Rm","the_display_takes_the_keys_only_for_a_text_field","native/host/src/platform/macos.rs#L374"],
    [4,1,"with nothing to say, it opens no window to say it.","","R","nothing_to_tell_opens_no_window","native/host/src/shim.rs#L1215"],
    [4,1,"every answer finds its question.","","R","json_id_token_extraction_handles_numbers_strings_and_notifications","native/host/src/shim.rs#L1331"],
    [4,1,"a command that is read late still counts from the moment you gave it.","","R","a_tray_command_keeps_the_moment_it_came","native/host/src/shim.rs#L1397"],
    [4,1,"ask the core something, and the answer comes on the same line.","","R","poll_only_ipc_and_sync_http_200_rpc_roundtrip","native/host/src/shim.rs#L1420"],
    [4,1,"a late answer is not given to the wrong question.","","R","http_bridge_unique_waiter_timeout_does_not_evict_newer_same_id","native/host/src/shim.rs#L1592"],
    [4,1,"it sleeps until there is something to do, then wakes at once.","","R","headless_pump_wakes_immediately_and_services_cfrunloop_timers","native/host/src/shim.rs#L2022"],
    [4,2,"after an update, macOS takes the permissions back.","to macOS every new version is a stranger, because Apple has not checked it. take Bloodhush off the list and add it again.","1"],
    [4,2,"the first double click.","macOS blocks the app, for the same reason. the steps are below.","2"],
    [4,0,"every button.","a browser presses them in a test. no person has pressed them all.",""],
    [4,0,"a screen reader.","a dictation app should be good at this. we have no record of a try.",""],
    [4,0,"macOS 26.","it was tried on 15 and on 27.",""],
    [5,1,"text, markdown, two kinds of subtitles and json all come out valid.","","B","Multi-format exporters produce valid .txt, .md, .srt, .vtt, and .json","packages/core_context/src/context_tests.blood#L121"],
    [5,1,"a file from version 0.1 still reads.","","B","0.1.0 legacy JSON decodes cleanly with v1.0.0 defaults and preserves legacy clipboardRestoreMs","packages/core_protocol/src/protocol_tests.blood#L164"],
    [5,1,"it knows which sound files each system can read.","","B","supported_media_extensions_for_platform, MicPolicy, InjectionOutcomeKind, and LidSuggestion round-trip","packages/core_protocol/src/protocol_tests.blood#L243"],
    [5,1,"settings survive closing the app.","","B","MemFs round-trip persistence for UI prefs, shortcuts, profiles, mic, lang, and onboarding","packages/core_store/src/store_tests.blood#L30"],
    [5,1,"a broken settings file does not take your history with it.","","B","Corrupt settings recovery and strict error surfacing plus corrupt NDJSON line skipping","packages/core_store/src/store_tests.blood#L81"],
    [5,1,"you find old texts by a few words from them.","","B","Multi-token scored full-text search, filters, star/delete, pagination, and export","packages/core_store/src/store_tests.blood#L157"],
    [5,1,"the history works with whatever disk it is given.","","B","StoreService.FsLayer works through capability provide","packages/core_store/src/store_tests.blood#L236"],
    [5,1,"search works in other scripts too.","","B","History search over Persian, CJK and curly-quoted text uses Unicode word boundaries","packages/core_store/src/store_tests.blood#L247"],
    [5,1,"settings from an older version open.","","B","Legacy settings.json without customHud or rewriteConfig loads cleanly with defaults","packages/core_store/src/store_tests.blood#L312"],
    [5,1,"looking does not write.","","B","LocalStore.open_readonly performs zero writes on missing dir and corrupt settings","packages/core_store/src/store_tests.blood#L333"],
    [5,1,"two thousand texts open in the right order.","","B","O(1) append_transcript and load_history_fs descending sort across 2000 records (0.1.0 compatible)","packages/core_store/src/store_tests.blood#L394"],
    [5,1,"an old settings file is brought up to date once, and your keys stay.","","B","migrate_settings upgrades 0.1.0 fixture idempotently while preserving custom bindings and clipboardRestoreMs","packages/core_store/src/store_tests.blood#L453"],
    [5,1,"the disk was full in the middle of a text: the next one is safe.","","B","A record cut off by a full disk is taken out again, so the next one is not lost with it","packages/core_store/src/store_tests.blood#L602"],
    [5,1,"a damaged history still opens, with every text that can be read.","","B","A damaged history never stops the start, keeps every readable record, and takes the next one","packages/core_store/src/store_tests.blood#L640"],
    [5,1,"one damaged letter in the settings costs that letter.","","B","Damaged settings never stop the start: a cut letter costs only itself, and the damaged file is kept","packages/core_store/src/store_tests.blood#L708"],
    [5,1,"a history it cannot read is never written over.","","B","A history that cannot be read at the start is never written over","packages/core_store/src/store_tests.blood#L743"],
    [5,1,"take back a deleted text, and it stands where it stood.","","B","A deleted text that is taken back stands where it stood, also after a restart","packages/core_store/src/store_tests.blood#L762"],
    [5,1,"delete a word, and it is gone from the safety copy too.","","B","Deleting a term or a snippet removes the copy of damaged settings","packages/core_store/src/store_tests.blood#L781"],
    [5,1,"several files picked at once all arrive.","","B","parse_dialog_paths_json decodes multi-file JSON arrays safely","packages/host_ffi/src/host_ffi_tests.blood#L212"],
    [5,1,"the command line understands what you ask.","","B","CLI argument parser handles all desktop, self-test, download, transcribe, and ui-server modes","packages/lede_app/src/cli_tests.blood#L3"],
    [5,1,"it refuses impossible settings on the command line.","","B","CLI --transcribe parses TinyASR v10 knobs and Auto-LID, rejecting out-of-range values","packages/lede_app/src/cli_tests.blood#L29"],
    [5,1,"subtitles made on the command line have the real times.","","B","CLI record carries real WAV duration, word timestamps and word-derived SRT/VTT/JSON segments","packages/lede_app/src/cli_tests.blood#L52"],
    [5,1,"names with commas between them are separate names.","","B","split_cli_context_phrases handles comma-separated phrases vs plain text","packages/lede_app/src/cli_tests.blood#L452"],
    [5,1,"a long recording shows how far it is, and which language it hears.","","Bs","Streaming file job: real file_progress/position, word timestamps, host-side Auto-LID and RTF label","packages/lede_core/src/controller_tests.blood#L395"],
    [5,1,"after a restart, new texts do not overwrite old ones.","","Bs","Reopened store seeds transcript and dictionary ids past existing ones (no id reuse)","packages/lede_core/src/controller_tests.blood#L465"],
    [5,1,"pick a file and it is written down. cancel, and nothing happens.","","Bs","file.pickAndEnqueue handles cancelled dialog and enqueues picked audio file into transcript pipeline","packages/lede_core/src/controller_tests.blood#L823"],
    [5,1,"an export goes where you said, and nowhere else.","","Bs","W2-B1.5: history.export rejects external destPath and writes only via saveDialog: true","packages/lede_core/src/controller_tests.blood#L1604"],
    [5,1,"the copy of a recording you dropped in is deleted when it has been written down.","","Bs","W2-B1.7: snapshot caps history to 50, emits supportedMediaExtensions/nativeEarcons/commitLatencyMs, cleans uploads & preserves RPC target IDs","packages/lede_core/src/controller_tests.blood#L1770"],
    [5,1,"settings it cannot write back do not stop it, and it says so.","","Bs","old settings that cannot be written back do not stop the start, and the window says so","packages/lede_core/src/controller_tests.blood#L1941"],
    [5,1,"a text still waiting for the rewriter is saved when you quit.","","Bs","Quitting saves a text that waits for the rewriting model","packages/lede_core/src/controller_tests.blood#L2119"],
    [5,1,"a text that could not be saved says so, and stays on the page.","","Bs","A dictation that could not be saved says so, wherever the text went, and is not listed in History","packages/lede_core/src/controller_tests.blood#L2135"],
    [5,1,"a recording without a word leaves nothing in the history.","","Bs","A recording without a word is done, but no entry of History","packages/lede_core/src/controller_tests.blood#L2886"],
    [5,1,"m4a and wav are read in small bites, and nothing is lost between them.","","R","streaming_media_read_with_137_sample_chunks","native/host/src/media.rs#L533"],
    [5,1,"empty, broken or cut off files, and films without sound, are refused.","","R","fault_injection_zero_byte_corrupt_truncated_no_audio_track_and_fifo","native/host/src/media.rs#L678"],
    [5,1,"stop in the middle of a file, and the file is let go.","","R","mid_read_close_cancels_cleanly","native/host/src/media.rs#L743"],
    [5,1,"it looks at the first bytes, not at the name of the file.","","R","detect_supported_media_ext_magic_accept_and_reject","native/host/src/media.rs#L771"],
    [5,1,"a wav recorded at another rate is converted.","","R","wav_loader_decodes_pcm16_with_fllr_chunk_and_resamples","native/host/src/shim.rs#L1361"],
    [5,1,"a wav with impossible numbers in it is refused.","","R","wav_loader_rejects_extreme_sample_rates_and_nan_float","native/host/src/shim.rs#L1728"],
    [5,1,"a file name cannot break out of its folder.","","R","save_dialog_default_name_sanitized","native/host/src/shim.rs#L1939"],
    [5,1,"a real m4a, made by the Mac itself, is opened.","","Rm","macos_decodes_real_m4a_via_audiotoolbox_and_screen_perm_is_readonly","native/host/src/shim.rs#L2131"],
    [5,2,"a damaged history.","it opens and keeps what it can read. but it does not tell you that something was damaged.",""],
    [5,2,"deleting a text on a full disk.","it needs a little room to write the shorter list. without it the text stays.",""],
    [5,0,"an hour of speech.","the longest clip we measured lasts one minute.",""],
    [5,0,"mp3 and flac.","the app knows them by their first bytes. no test has listened to one.",""],
    [5,0,"our subtitles in a real player.","the format is right on paper.",""],
    [6,1,"your words are spelled the way you typed them.","","B","A term is spelled as the person typed it, also when the recognizer wrote it by itself","packages/core_context/src/context_tests.blood#L456"],
    [6,1,"Blood and Rust are in one program, and each can call the other.","","B","Real liblede_host.a link smoke: tinyasr_version()==10 and lede_shim_ping()==1","packages/host_ffi/src/host_ffi_tests.blood#L3"],
    [6,1,"give it a broken speech file: it says no, and does not crash.","","B","Corrupt model buffer passed to real lede_asr_load fails safely with NULL (no crash)","packages/host_ffi/src/host_ffi_tests.blood#L44"],
    [6,1,"words, corrections and full stops from the engine are read correctly.","","B","TinyASR JSON event and word array parsers handle partial, commit, replace, and join","packages/host_ffi/src/host_ffi_tests.blood#L56"],
    [6,1,"every word comes with the time it was said.","","B","TinyASR v10 parser yields word timestamps (ms), eou probability, and TinyPAR replace words","packages/host_ffi/src/host_ffi_tests.blood#L91"],
    [6,1,"junk instead of a speech file is refused with a reason.","","B","Real liblede_host.a: P-core detection, LID/ASR load of junk files fail closed (NULL), WAV errors are typed","packages/host_ffi/src/host_ffi_tests.blood#L118"],
    [6,1,"asked to listen without a speech file, it explains what is missing.","","B","AsrEngine.Live: typed ModelLoadFailed on corrupt model, ModelNotLoaded without models, no-LID detection is None","packages/host_ffi/src/host_ffi_tests.blood#L144"],
    [6,1,"silence from the engine is understood as silence.","","B","TinyASR session parser handles [] fast-path and vad_prob clamping","packages/host_ffi/src/host_ffi_tests.blood#L166"],
    [6,1,"\"system default\" follows the system, and is not taken for a microphone.","","B","System default is no microphone of its own","packages/host_ffi/src/host_ffi_tests.blood#L237"],
    [6,1,"change the display while you talk, and the microphone never stops.","","Bs","Live preset switching mid-dictation never restarts or drops audio","packages/lede_core/src/controller_tests.blood#L9"],
    [6,1,"speed, processor and vocabulary settings really reach the engine.","","Bs","AsrConfig: asr.setConfig persists beam/lowCpu/threads/TinyPAR/context and models.inspectLoaded reports P-cores","packages/lede_core/src/controller_tests.blood#L252"],
    [6,1,"the first guess, the correction and the paragraph all arrive in order.","","Bs","Two-pass partials, eou probability, TinyPAR replace and word.join spacing reach snapshot, history and SRT","packages/lede_core/src/controller_tests.blood#L346"],
    [6,1,"the same words always give the same subtitles.","","B","segments_from_words and rtf_label are deterministic","packages/lede_core/src/controller_tests.blood#L446"],
    [6,1,"with no language installed it says so, and leaves the microphone off.","","Bs","dictation.start with 0 installed ASR packs emits friendly NO_MODEL_INSTALLED error without starting mic","packages/lede_core/src/controller_tests.blood#L901"],
    [6,1,"without the part that notices speech, it fetches it instead of guessing.","","Bs","Missing Silero VAD auto-enqueues download, emits SILERO_VAD_MISSING, and stop clears Error","packages/lede_core/src/controller_tests.blood#L946"],
    [6,1,"the clock on the display runs while you talk.","","Bs","audio.spectrum carries live elapsedMs while recording","packages/lede_core/src/controller_tests.blood#L995"],
    [6,1,"a moment without news does not wipe the words you already see.","","Bs","Empty sub-chunk TinyASR push ticks preserve prior open/tail partials without flashing empty","packages/lede_core/src/controller_tests.blood#L1043"],
    [6,1,"the last syllable counts too: sound still waiting is heard before it finishes.","","Bs","W2-B1.2: tail PCM drain, 64 ctx_phrases, vad_prob, LID suggestion, EOU auto-commit, O(1) stable_text, priority gate, mic state & earcons","packages/lede_core/src/controller_tests.blood#L1377"],
    [6,1,"with nothing to do, it looks up only every 30 seconds.","","Bs","W2-B1.4: next_poll_timeout_ms adaptive tiers, tick_permissions backoff & TCC mid-session re-poll, active_app(true) on start","packages/lede_core/src/controller_tests.blood#L1543"],
    [6,1,"when you fall silent, the meter falls silent.","","Bs","W4-B1: Option<f32> vad_prob clears on Some(0.0) and preserves on None; focus-drift respects InjectionMode.None","packages/lede_core/src/controller_tests.blood#L1842"],
    [6,1,"the window draws first, the heavy speech files load after it.","","B","models load after the first page had time to draw, or at a fixed latest time","packages/lede_core/src/controller_tests.blood#L1952"],
    [6,1,"it opens the microphone first and asks its other questions later.","","Bs","dictation opens the microphone before it asks for the window title","packages/lede_core/src/controller_tests.blood#L1977"],
    [6,1,"quit in the middle of a sentence, and the words are kept.","","Bs","Quitting saves a running dictation first, without the rewriting model and without pasting","packages/lede_core/src/controller_tests.blood#L2100"],
    [6,1,"no microphone? it says that, and does not blame a permission.","","Bs","A computer without a microphone says so, and not that a permission is missing","packages/lede_core/src/controller_tests.blood#L2373"],
    [6,1,"you say nothing, it writes nothing down.","","Bs","A dictation without a word is no entry of History, and it is said","packages/lede_core/src/controller_tests.blood#L2459"],
    [6,1,"when no sound arrives it says so while you are still talking.","","Bs","A recording of pure silence says that no sound came, while the person still speaks","packages/lede_core/src/controller_tests.blood#L2757"],
    [6,1,"while macOS asks for the microphone, nobody says that it is silent.","","Bs","The time in which macOS asks for the microphone is not silence","packages/lede_core/src/controller_tests.blood#L2789"],
    [6,1,"the same on Linux, where the system lists one anyway.","","Bs","Linux without a microphone does not record: the list holds only the system's default","packages/lede_core/src/controller_tests.blood#L2828"],
    [6,1,"a language detector of the wrong build is refused.","","R","asr_issue_118_rejects_128_mel_tlid_and_accepts_80_mel","native/host/src/asr.rs#L1031"],
    [6,1,"the engine cannot be changed while it is listening.","","R","asr_active_session_guard_blocks_mutations_and_releases_on_free","native/host/src/asr.rs#L1058"],
    [6,1,"a long answer from the engine is kept until somebody has room for it.","","R","asr_vad_prob_json_skips_last_json_copy_when_fit_and_caches_on_overflow","native/host/src/asr.rs#L1106"],
    [6,1,"it takes four processor cores at most, and leaves you the others.","","R","automatic_threads_are_at_least_one_and_at_most_four","native/host/src/asr.rs#L1141"],
    [6,1,"it prefers a wired or built-in microphone to a Bluetooth one.","","R","select_mic_device_priority_and_010_name_fallback","native/host/src/audio.rs#L1180"],
    [6,1,"a microphone that goes dead is noticed after two seconds.","","R","capture_health_stall_watchdogs_and_early_live_non_downgrade","native/host/src/audio.rs#L1253"],
    [6,1,"the four small sounds are quiet and do not click.","","R","oncelock_earcon_waveforms_are_bounded_small_and_click_free","native/host/src/audio.rs#L1299"],
    [6,1,"a tone goes in, and the same tone comes out, as loud as it was.","","R","capture_processor_pushes_16k_samples_and_computes_levels","native/host/src/audio.rs#L1378"],
    [6,1,"it can ask for the microphones again and again. on Windows that once crashed.","","R","devices_can_be_asked_for_when_the_thread_that_asked_first_is_gone","native/host/src/audio.rs#L1444"],
    [6,1,"stopping twice is as good as stopping once.","","R","audio_capture_stop_and_drop_are_idempotent","native/host/src/audio.rs#L1451"],
    [6,1,"two microphones with the same name can be told apart.","","R","the_list_begins_with_the_default_and_tells_twins_apart","native/host/src/audio.rs#L1485"],
    [6,1,"big blocks of sound keep every sample while they grow.","","Rm","contents_survive_every_way_across_the_threshold","native/host/src/big_alloc.rs#L109"],
    [6,1,"memory it no longer needs goes back to the system at once.","","Rm","freed_big_buffers_leave_the_process","native/host/src/big_alloc.rs#L126"],
    [6,1,"big blocks of memory start where the processor wants them.","","Rm","big_alignments_hold","native/host/src/big_alloc.rs#L137"],
    [6,1,"it is the engine we think it is, and it refuses junk.","","R","tinyasr_version_is_10_and_corrupt_load_fails_safely","native/host/src/shim.rs#L1222"],
    [6,1,"nothing at all, handed to the language detector, is handled.","","R","new_lid_and_last_json_wrappers_are_null_safe","native/host/src/shim.rs#L1246"],
    [6,1,"sound comes out in the order it went in.","","R","spsc_audio_ring_fifo_order","native/host/src/shim.rs#L1347"],
    [6,2,"two languages in one dictation.","it listens for the language once, at the start. what comes in another one turns into nonsense.",""],
    [6,2,"rare names.","of 17 words full of technical names, 7 came out wrong. with the names in your list first, 1.",""],
    [6,0,"an accent","we measured the accent of one computer voice.","3"],
    [6,0,"a room with other people in it.","our clips were made in perfect silence.",""],
    [6,0,"a whisper.","with this name, we really should know.",""],
    [6,0,"two people at once.","our clips have one voice each.",""],
    [6,0,"a Bluetooth headset.","the tests choose between microphones that do not exist.",""],
    [6,0,"any other Mac.","every speed on this page comes from one M5 Max, which is not a modest computer.",""],
    [6,0,"whether the paragraphs are in the right place.","two tests of the engine would tell. they cannot find their file, and pass anyway.",""],
    [7,1,"the checksum maths matches the official examples.","","B","FIPS 180-4 SHA-256 matches official NIST test vectors","packages/core_models/src/models_tests.blood#L3"],
    [7,1,"all 41 speech files are listed, each with its checksum.","","B","Catalog has all 41 verified TelegramMessenger/TinyASR files with valid 64-hex SHA-256s","packages/core_models/src/models_tests.blood#L11"],
    [7,1,"it knows which languages run from right to left.","","B","Language lookup and RTL classification resolve all key scripts accurately","packages/core_models/src/models_tests.blood#L30"],
    [7,1,"94 variants, 75 languages, no name left over.","","B","canonical_tinyasr_lang and all_language_options cover all 94 variants across 75 languages","packages/core_models/src/models_tests.blood#L54"],
    [7,1,"a file with the wrong checksum is not even unpacked.","","B","verify_and_unpack succeeds on valid gzip + matching SHA-256 and rejects ModelCorrupt","packages/core_models/src/models_tests.blood#L86"],
    [7,1,"a failed download gives a reason, not a number.","","B","A failed download says what to do instead of a number","packages/host_ffi/src/host_ffi_tests.blood#L13"],
    [7,1,"two downloads never write into the same file.","","B","Download temp file names are unique per job","packages/host_ffi/src/keys_tests.blood#L216"],
    [7,1,"a damaged download is thrown away, not opened.","","Bs","Corrupt model download fails closed with MODEL_CORRUPT; valid local import unpacks cleanly","packages/lede_core/src/controller_tests.blood#L157"],
    [7,1,"it waits until it is 70% sure which language you speak.","","Bs","Live Auto-LID: candidate restriction, p >= 0.70 decision, and buffered PCM replay into the new session","packages/lede_core/src/controller_tests.blood#L296"],
    [7,1,"add the language detector, and it works at once. delete it, and it is gone.","","Bs","Importing TinyLID + Silero loads Auto-LID immediately; delete clears it","packages/lede_core/src/controller_tests.blood#L492"],
    [7,1,"press download twice, and it downloads once.","","Bs","Concurrent model.download for one pack is deduplicated to the in-flight job","packages/lede_core/src/controller_tests.blood#L522"],
    [7,1,"a language brings along the part it cannot work without.","","Bs","model.download for any ASR pack auto-downloads silero_vad prerequisite once","packages/lede_core/src/controller_tests.blood#L850"],
    [7,1,"choose a language you do not have, and it tells you.","","Bs","Uninstalled explicit language pack emits LANG_PACK_NOT_INSTALLED and switching language clears Error","packages/lede_core/src/controller_tests.blood#L977"],
    [7,1,"one key jumps between your two languages, and both are ready.","","Bs","W2-B1.1: init migrates 0.1.0 settings, preload_models is idempotent, setLanguage and flipLanguage warm-load packs","packages/lede_core/src/controller_tests.blood#L1329"],
    [7,1,"with a fixed language, the detector stays on the disk.","","Bs","preload leaves TinyLID on disk while the language is fixed","packages/lede_core/src/controller_tests.blood#L1959"],
    [7,1,"a full disk ends a download with a reason and a second chance.","","Bs","A model that cannot be written ends in an error the page hears about, and can be tried again","packages/lede_core/src/controller_tests.blood#L2428"],
    [7,1,"a language that is missing is called by its name.","","Bs","A language that is not installed is named, and its code goes to the page; a recording says it too","packages/lede_core/src/controller_tests.blood#L2871"],
    [7,1,"choose a language in one window, and the other knows.","","Bs","the window and the display hear of a language that was chosen in the other","packages/lede_core/src/controller_tests.blood#L2917"],
    [7,0,"Russian and Ukrainian.","they share a pack with English, and only English was measured.",""],
    [7,0,"Spanish, Italian and Portuguese.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"French and German.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Dutch, Swedish, Norwegian, Danish, Icelandic and Afrikaans.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Polish, Czech and Slovak.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Bulgarian, Serbian, Croatian, Bosnian, Slovenian and Macedonian.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Hungarian, Finnish and Estonian.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Romanian and Albanian.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Lithuanian and Latvian.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Greek.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Belarusian.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Turkish and Azerbaijani.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Arabic.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Hebrew.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Persian.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"English and Persian.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Kurdish.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Georgian and Armenian.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Uzbek.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Kazakh and Kyrgyz.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Tatar and Bashkir.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Tajik.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Turkmen.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Mongolian.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Chinese.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Cantonese.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Japanese.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Korean.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Vietnamese.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Indonesian and Malay.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Thai and Lao.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Khmer.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Burmese.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Hindi, Marathi and Urdu.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Bengali.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Gujarati, Bengali, Punjabi, Sinhala, Odia and Assamese.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Tamil, Telugu, Kannada and Malayalam.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""],
    [7,0,"Amharic.","the pack is there and its checksum is known. nobody here has measured how well it hears.",""]
  ];
  /* end of data */
  if (!host) return;
  const { clamp, hash, calm } = Ink, WIDE = 4, CODE = `https://github.com/HMarzban/bloodhush/blob/v${VERSION}/`;
  const all = ROWS.map(([part, state, what, more, tag, name, where], id) => ({ id, part, state, what, more, tag, name, where })), of = (s) => all.filter((a) => a.state === s);
  const racks = PARTS.map((name, i) => { const own = all.filter((a) => a.part === i); own.forEach((a, j) => { a.row = Math.floor(j / WIDE); a.col = j % WIDE; }); return { name, own, rows: Math.ceil(own.length / WIDE) }; });
  const TABS = [["all", "all"], ["1", "pass"], ["0", "not tried"], ["2", "fail"]], WORD = { 1: "passes", 0: "nobody has tried", 2: "known to fail" };
  const mark = (x) => `<svg viewBox="0 0 13 13" aria-hidden="true"><circle cx="6.5" cy="6.5" r="5.8"/>${x ? '<path d="M4.4 4.4l4.2 4.2M8.6 4.4l-4.2 4.2"/>' : ""}</svg>`;
  const list = (s, head) => `<div><b>${head}</b><ul>${of(s).filter((a) => a.tag > "0" && a.tag < "9").sort((a, b) => a.tag - b.tag).map((a) => `<li><button type="button" data-id="${a.id}">${mark(s)}<span>${a.what}</span></button></li>`).join("")}</ul></div>`;

  host.insertAdjacentHTML("beforeend", `<style>
#${host.id} .rack{position:relative}#${host.id} .rack canvas{display:block;width:100%;cursor:crosshair;touch-action:pan-y;-webkit-tap-highlight-color:#0000}
#${host.id} .field:focus-visible{outline:0}#${host.id} .rack:has(.field:focus-visible){outline:1px solid var(--white);outline-offset:8px}
#${host.id} .told{min-height:208px;margin-top:20px}@media(min-width:520px){#${host.id} .told{min-height:158px}}#${host.id} .told p{margin:0;text-wrap:pretty}#${host.id} .told .own{margin-top:8px;overflow-wrap:anywhere}
#${host.id} .told .own a{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1;overflow:hidden;word-break:break-all}#${host.id} .sky .own a{-webkit-line-clamp:2;word-break:normal}
#${host.id} .told .is{margin-bottom:6px}
#${host.id} .tall{display:flex;flex-direction:column}#${host.id} .tall .told{order:-1;min-height:205px;margin:0 0 12px}
#${host.id} .names{position:relative;height:42px}#${host.id} .names span{position:absolute;white-space:nowrap;line-height:1.45}#${host.id} .names i{display:block;font-style:normal;color:var(--dark)}#${host.id} .names .on{color:var(--white)}
#${host.id} .known{margin-top:var(--g3)}#${host.id} .sky+.known{margin-top:var(--g4)}#${host.id} ul{margin:12px 0 0;padding:0;list-style:none;display:grid;gap:8px}
#${host.id} li button{appearance:none;font:inherit;color:var(--dim);background:none;border:0;padding:0;display:grid;grid-template-columns:13px 1fr;gap:12px;text-align:start;cursor:pointer;transition:color var(--answer)}
#${host.id} li button:hover,#${host.id} li .on{color:var(--white)}#${host.id} li svg{width:13px;height:13px;margin-top:6px;fill:none;stroke:var(--white);stroke-width:1.1;overflow:visible}#${host.id} li path{stroke:var(--kick);stroke-width:1.3}
#${host.id} .sky .told{position:absolute;z-index:1;top:0;left:0;min-height:0;margin:0;pointer-events:none}#${host.id} .sky .told a{pointer-events:auto}
@media(pointer:coarse){#${host.id} ul{gap:0}#${host.id} li button{padding:9px 0;min-height:44px}}
</style>
<div class="bar-top"><div class="tabs" aria-label="which of them"></div><button class="act" type="button">next</button></div>
<p class="cap">${of(1).length} tests, all passed on a Mac. ${of(1).filter((a) => a.tag[1] === "s").length} use stand-ins. <b>${matchMedia("(pointer:coarse)").matches ? "tap" : "point at"} a dot or a ring.</b></p>
<div class="rack"><div class="field" role="slider" tabindex="0" aria-label="tests and gaps. arrow keys walk through them" aria-valuemin="1" aria-valuemax="${all.length}"><canvas aria-hidden="true"></canvas></div><div class="names tiny" aria-hidden="true">${racks.map((r) => `<span>${r.name}<i>${r.own.filter((a) => a.state === 1).length} of ${r.own.length}</i></span>`).join("")}</div><div class="told"><p class="tiny is"></p><p class="white what"></p><p class="more"></p><p class="tiny own"></p></div></div>
<div class="facts known">${list(0, "nobody has tried")}${list(2, "known to fail")}</div>`);
  const $ = (q) => host.querySelector(q), rack = $(".rack"), field = $(".field"), told = $(".told"), canvas = $("canvas"), names = [...host.querySelectorAll(".names span")], listed = [...host.querySelectorAll("li button")];
  let tab = "all", chosen = all.find((a) => a.tag === "1" && !a.state), full = calm.matches ? 99 : 0, lit = racks.map(() => "all"), kept = false, geo;
  const wanted = (a, t = tab) => t === "all" || a.state === +t;

  /* ---- where everything stands ---- */
  const plan = (w) => {
    const across = w < 560 ? 4 : 8, sky = w > 840, gap = across === 4 ? 8 : 10, pitch = Math.min(24, Math.floor(((w - gap * (across - 1)) / across - 4) / WIDE)), body = pitch * WIDE + 4, step = (w - body) / (across - 1);
    rack.classList.toggle("sky", sky); rack.classList.toggle("tall", across === 4); // two rows of towers fill a phone: what was tapped is said above them
    let y = sky ? 48 : 4; const lines = [];
    for (let i = 0; i < racks.length; i += across) {
      const row = racks.slice(i, i + across), tall = Math.max(...row.map((r) => r.rows)) * pitch + 4; y += tall;
      row.forEach((r, j) => { r.x = Math.round(j * step); r.w = body; r.h = r.rows * pitch + 4; r.floor = y; });
      lines.push(y); y += across === 4 ? 56 : 8;
    }
    all.forEach((a) => { const r = racks[a.part]; a.x = r.x + 2 + (a.col + 0.5) * pitch; a.y = r.floor - 2 - (a.row + 0.5) * pitch; });
    geo = { w, h: across === 4 ? y - 48 : y, pitch, r: Math.floor(pitch / 2) - 2, lines };
    if (sky) told.style.width = Math.round(racks[5].x - 14) + "px"; else told.style.width = "";
    names.forEach((n, i) => { n.style.left = Math.min(racks[i].x, w - n.offsetWidth) + "px"; n.style.top = racks[i].floor - geo.h + 6 + "px"; });
    // the grain of the plate: long, soft, lying streaks
    const soft = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, n = (a, b) => hash(a * 12.7 + b * 57.3); return (n(i, j) * (1 - u) + n(i + 1, j) * u) * (1 - v) + (n(i, j + 1) * (1 - u) + n(i + 1, j + 1) * u) * v; };
    racks.forEach((r) => { r.grain = Float32Array.from({ length: r.w * r.h }, (_, k) => { const x = k % r.w, y = Math.floor(k / r.w); return 0.66 - 0.3 * (x / r.w) - 0.34 * (y / r.h) + (soft((x + r.x) * 0.03, (y - r.h) * 0.13) - 0.5) * 0.3; }); });
    return geo.h;
  };

  /* ---- the drawing. every other line of dots is dark, as in a printed halftone ---- */
  const plate = (p, r) => {
    const top = r.floor - r.h, g = lit[racks.indexOf(r)] === "all" ? 1 : 0.6;
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) p.lit(r.x + x, top + y, r.grain[y * r.w + x] * (y & 1 ? 0.3 : 1) * g);
    for (let x = 0; x < r.w; x++) { p.dotAt(r.x + x, top, 3); if (x & 1) p.dotAt(r.x + x, top + 1, 3); }
    for (let y = 0; y < r.h; y++) { p.dotAt(r.x, top + y, 3); if (y & 1) p.dotAt(r.x + 1, top + y, 2); }
  };
  const round = (cx, cy, r, f) => { const n = Math.ceil(r); for (let y = -n; y <= n; y++) for (let x = -n; x <= n; x++) { const d = Math.hypot(x, y); if (d <= r) f(Math.floor(cx) + x, Math.floor(cy) + y, x / r, y / r, d); } };
  const hole = (p, a, on) => round(a.x, a.y, geo.r + 0.4, (x, y, u, v, d) => {
    if (p.paper && !on) return p.dotAt(x, y, d > geo.r - 0.6 && d <= geo.r + 0.2 ? 2 : 3); // what is not asked for sinks into the dark plate
    p.cut(x, y); const low = (u + v) * 0.7;
    if (p.paper && a.state === 0) { if (d <= geo.r - 1.2) p.dotAt(x, y, 3); return; } // on paper an empty hole is dark, with a light rim
    if (d > geo.r - 0.6) p.dotAt(x, y, on ? 3 : 1); else if (on && d > geo.r - 2.6 && low > 0.35 && !(y & 1)) p.dotAt(x, y, 2);
  });
  const cross = (p, a, on) => { const n = Math.round(geo.r * 0.46); for (let i = -n; i <= n; i++) for (let k = 0; k < 2; k++) for (const s of [1, -1]) p.dotAt(Math.floor(a.x) + i * s + k, Math.floor(a.y) + i, on ? (i < 0 ? 3 : 2) : p.paper ? 2 : 1, on ? "r" : "w"); };
  const bead = (p, a, on) => round(a.x, a.y, geo.r + 0.4, (x, y, u, v, d) => {
    if (p.paper && !on) return p.dotAt(x, y, d <= geo.r - 0.6 && !(y & 1) && !(x & 1) ? 1 : 3);
    if (d > geo.r - 0.6) return p.cut(x, y);
    const up = Math.sqrt(Math.max(0, 1 - u * u - v * v)), light = clamp(-u * 0.5 - v * 0.58 + up * 0.62), shine = (u + 0.34) ** 2 + (v + 0.38) ** 2, thin = y & 1 ? 0.62 : 1;
    if (!on) { p.cut(x, y); if (!(y & 1) && !(x & 1)) p.dotAt(x, y, 1); return; }
    if (shine < 0.035) return p.paper ? p.cut(x, y) : p.dotAt(x, y, 3);
    p.put(x, y, p.paper ? (0.62 - light * 0.6) * thin : (0.1 + light * 0.5) * thin);
  });
  const draw = (p) => {
    if (!geo) return;
    for (const y of geo.lines) for (let x = 0; x < p.w; x += 2) p.dotAt(x, y + 1, 1);
    for (let i = 0; i < 46 && rack.classList.contains("sky"); i++) { const x = hash(i * 3 + 5) * p.w, y = hash(i * 7 + 2) * p.h * 0.8; if ((y < 130 && x < racks[5].x) || racks.some((r) => x > r.x - 4 && x < r.x + r.w + 4 && y > r.floor - r.h - 6)) continue; p.dotAt(x, y, hash(i) > 0.75 ? 3 : 1); }
    racks.forEach((r) => plate(p, r));
    for (const a of all) { const on = wanted(a, lit[a.part]); if (a.state === 1 && a.row < full) bead(p, a, on); else { hole(p, a, on); if (a.state === 2 && a.row < full) cross(p, a, on); } }
    const R = geo.r + 2.6; round(chosen.x, chosen.y, R + 0.5, (x, y, u, v, d) => { if (d > geo.r + 0.5) p.cut(x, y); });
    for (let i = 0, n = Math.round(R * 2.1); i < n; i++) { const t = (i / n) * Math.PI * 2; p.dotAt(Math.round(Math.floor(chosen.x) + Math.cos(t) * R), Math.round(Math.floor(chosen.y) + Math.sin(t) * R), 3); }
    if (!rack.classList.contains("sky")) return;
    // a thread between two columns of holes, out of the plate and up to the words
    const x = Math.floor(chosen.x + geo.pitch / 2), left = $(".is span").offsetWidth + 10, below = x < racks[5].x - 14, y0 = below ? told.offsetHeight + 10 : 10;
    for (let y = y0; y <= chosen.y; y++) { p.cut(x - 1, y); p.cut(x + 1, y); p.dotAt(x, y, 3); }
    if (!below) for (let i = left; i <= x; i++) p.dotAt(i, y0, 3);
    const ex = below ? x : left; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) p.dotAt(ex + i, y0 + j, 3);
  };
  const pic = Ink.screen(canvas, { dot: 1, height: plan, live: false, draw });

  /* ---- what it says ---- */
  const how = (a) => a.more || `a ${a.tag[0] === "B" ? "Blood" : "Rust"} test${a.tag[1] === "s" ? ". the microphone and the engine in it are stand-ins" : ""}. it passes on ${a.tag[1] === "m" ? "a Mac" : "macOS and Linux"}.`;
  const choose = (a) => {
    chosen = a; const w = $(".what"), own = $(".own");
    $(".is").innerHTML = `<span>${PARTS[a.part]}, ${WORD[a.state]}</span>`; w.textContent = a.what; $(".more").textContent = how(a);
    own.replaceChildren(); if (a.name) { const l = document.createElement("a"); l.href = CODE + a.where; l.textContent = a.name; l.title = a.name; own.append(l); }
    field.setAttribute("aria-valuenow", a.id + 1); field.setAttribute("aria-valuetext", `${PARTS[a.part]}, ${WORD[a.state]}: ${a.what} ${how(a)}`);
    names.forEach((n, i) => n.classList.toggle("on", i === a.part)); listed.forEach((b) => b.classList.toggle("on", +b.dataset.id === a.id)); pic.redraw();
  };
  const steps = (n, ms, f) => { if (calm.matches) { for (let i = 1; i <= n; i++) f(i); return pic.redraw(); } let i = 0; const t = setInterval(() => { f(++i); pic.redraw(); if (i >= n) clearInterval(t); }, ms); return t; };
  let sweep; Ink.tabs($(".tabs"), TABS, (v, _, user) => {
    tab = v; if (!user) return; clearInterval(sweep); sweep = steps(racks.length, 22, (i) => { lit[i - 1] = tab; });
    if (!wanted(chosen)) choose(all.find((a) => wanted(a) && a.tag === "1") || all.find((a) => wanted(a) && a.what.includes("umbrella")));
  });

  /* ---- pointer, keys, and the button for a thumb ---- */
  const under = (e) => { const { x, y } = pic.at(e); let best, near = geo.pitch * 0.75; for (const a of all) { const d = Math.hypot(a.x - x, a.y - y); if (d < near && wanted(a)) { near = d; best = a; } } return best; };
  canvas.addEventListener("pointermove", (e) => { if (kept && e.pointerType === "mouse") return; const a = under(e); if (a && a !== chosen) choose(a); });
  canvas.addEventListener("pointerdown", (e) => { const a = under(e); if (!a) return; kept = !(kept && a === chosen); if (a !== chosen) choose(a); });
  rack.addEventListener("pointerleave", () => { kept = false; });
  field.addEventListener("keydown", (e) => {
    const go = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], some = all.filter((a) => wanted(a)); let to;
    if (e.key === "Home") to = some[0]; else if (e.key === "End") to = some.at(-1); else if (!go) return; else {
      let near = Infinity; for (const a of some) { const x = a.x - chosen.x, y = a.y - chosen.y, on = x * go[0] + y * go[1], off = Math.abs(x * go[1]) + Math.abs(y * go[0]); if (on > 2 && on + off * 3 < near) { near = on + off * 3; to = a; } }
    }
    e.preventDefault(); if (to) choose(to);
  });
  $(".act").onclick = () => { const some = all.filter((a) => wanted(a)); choose(some[(some.indexOf(chosen) + 1) % some.length]); };
  listed.forEach((b) => { b.onclick = () => { const a = all[+b.dataset.id]; if (!wanted(a)) host.querySelector('[data-v="all"]').click(); choose(a); }; });

  // the first time it is seen every hole is empty. then the beads come in, from the floor up
  const seen = new IntersectionObserver((es) => { if (!es.at(-1).isIntersecting) return; seen.disconnect(); if (full < 99) steps(Math.max(...racks.map((r) => r.rows)), 45, (i) => { full = i; }); }, { threshold: 0.3 }); seen.observe(canvas);
  choose(chosen);
  return { choose: (id) => choose(all[id]), get state() { return { total: of(1).length, tried: of(1).length, open: of(0).length, failing: of(2).length, chosen: { ...chosen }, tab }; } };
};
