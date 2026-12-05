from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import threading
import webbrowser

class LocalHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
    def list_directory(self, path):
        self.send_error(403)
        return None

os.chdir(Path(__file__).resolve().parent / "dist")
with ThreadingHTTPServer(("127.0.0.1", 0), LocalHandler) as server:
    url=f"http://127.0.0.1:{server.server_port}/"
    print("Prueba de solo lectura: " + url)
    print("Para cerrar, presiona Ctrl+C en esta ventana.")
    threading.Timer(0.3, lambda: webbrowser.open(url)).start()
    try: server.serve_forever()
    except KeyboardInterrupt: pass
