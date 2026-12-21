"""Local preview server: static files plus the same live relay as tools/live-relay. Usage: python tools/serve.py [port]"""
import functools, http.server, pathlib, sys, threading, time, urllib.request

FEEDS = {'/live/vehicles': 'vehiclePositions', '/live/trips': 'tripUpdates'}
cache, lock = {}, threading.Lock()

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_GET(self):
        feed = FEEDS.get(self.path.split('?')[0])
        if not feed:
            return super().do_GET()
        with lock:
            at, body = cache.get(feed, (0, b''))
            if time.time() - at > 15:
                try:
                    req = urllib.request.Request('https://gtfs.tpbi.ro/api/gtfs-rt/' + feed, headers={'User-Agent': 'busola-map/1.0'})
                    body = urllib.request.urlopen(req, timeout=10).read()
                    cache[feed] = (time.time(), body)
                except OSError:
                    return self.send_error(502)
        self.send_response(200)
        self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        if len(args) > 1 and str(args[1])[:1] in '45':
            super().log_message(fmt, *args)

root = pathlib.Path(__file__).resolve().parent.parent
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8140
http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Handler, directory=str(root))).serve_forever()
