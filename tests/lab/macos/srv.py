# guest: page with a chat-like field. Every Enter that the page gets is written down with the text that stood there
import http.server, os, socketserver, time

L = open(os.path.expanduser("~/t/send.log"), "a", buffering=1)
P = b"""<!doctype html><meta charset=utf8><title>chat</title><body style="font:20px sans-serif"><input id=i size=60 autofocus><ul id=u></ul><script>
i.focus();onfocus=()=>i.focus();
function p(k,v){fetch('/x',{method:'POST',body:k+' ['+v+']'})}
i.addEventListener('keydown',e=>{if(e.key=='Enter'){p('ENTER',i.value);u.insertAdjacentHTML('beforeend','<li>'+(i.value||'(empty)'));i.value=''}else p('KEY '+e.key,i.value)});
i.addEventListener('paste',e=>p('PASTE',e.clipboardData.getData('text')));
</script>"""


class S(http.server.BaseHTTPRequestHandler):
    def do_GET(s):
        s.send_response(200)
        s.send_header("content-type", "text/html")
        s.end_headers()
        s.wfile.write(P if s.path == "/" else b"")

    def do_POST(s):
        b = s.rfile.read(int(s.headers["content-length"])).decode()
        L.write("%.3f %s\n" % (time.time() % 1000, b))
        s.send_response(200)
        s.end_headers()

    def log_message(*a):
        pass


class Server(http.server.ThreadingHTTPServer):
    def server_bind(s):
        # HTTPServer looks up the name of the computer here, and macOS then asks whether Python may search the network
        socketserver.TCPServer.server_bind(s)
        s.server_name, s.server_port = s.server_address


Server(("127.0.0.1", 8123), S).serve_forever()
