"""Laboratorio sintético. Linux, Python 3.10+, SQLite FTS5."""
import json
import resource
import statistics
import time
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from http.server import HTTPServer

from history_http import Handler, Pages


def measure():
    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        server.pages = Pages()
        port = server.server_port
        server.timeout = 10

        def get(term):
            conn = HTTPConnection("127.0.0.1", port, timeout=10)
            try:
                start = time.perf_counter()
                conn.request("GET", "/__lab/bm-history?q=" + term)
                response = conn.getresponse()
                data = json.loads(response.read())
                assert response.status == 200 and data["ids"]
                return 1000 * (time.perf_counter() - start), data["ids"]
            finally:
                conn.close()

        with ThreadPoolExecutor(4) as pool:
            for group in ("repeat", "mixed"):
                times = []
                t = time.process_time()
                for i in range(30):
                    terms = ["abrigo"] * 4 if group == "repeat" else [
                        "abrigo", "blusa", "MK00381", "modelo%20" + str(i)]
                    futures = [pool.submit(get, q) for q in terms]
                    for _ in futures:
                        server.handle_request()
                    results = [f.result() for f in futures]
                    if group == "repeat":
                        assert all(ids == results[0][1] for _, ids in results)
                    times.extend(ms for ms, _ in results)
                print(json.dumps(dict(group=group, requests=len(times),
                                      median_ms=round(statistics.median(times), 2),
                                      p95_ms=round(sorted(times)[113], 2),
                                      cpu_ms=round(1000*(time.process_time()-t)),
                                      peak_mib=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024, 1))))
        server.pages.index.db.close()


if __name__ == "__main__":
    measure()
