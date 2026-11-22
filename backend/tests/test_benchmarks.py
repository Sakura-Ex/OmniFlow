"""Benchmark transport accepts HTTP endpoints, not local files or custom schemes."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import httpx
import pytest

from backend.benchmarks.run import model, sample
from backend.solver import solve_lp


@pytest.mark.parametrize('url', ['file:///tmp/model', 'ftp://localhost/model', 'data:application/json,{}'])
def test_benchmark_rejects_non_http_targets(url):
    """Reject unsupported transports before attempting to read or send data."""
    with pytest.raises(httpx.UnsupportedProtocol):
        sample({}, url)


@pytest.fixture
def benchmark_server():
    """Serve actual solver responses or a redirect on an isolated local port."""
    requests = []
    redirect = []

    class Handler(BaseHTTPRequestHandler):
        """Serve deterministic measurement and redirect responses for benchmark tests."""
        def do_POST(self):
            """Capture the submitted JSON and return the selected fixture response."""
            payload = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            requests.append((self.path, self.headers['Content-Type'], payload))
            self.send_response(302 if redirect else 200)
            if redirect:
                self.send_header('Location', redirect[0])
            self.end_headers()
            self.wfile.write(b'{}' if redirect else solve_lp(payload).model_dump_json().encode())

        def log_message(self, *args):
            """Keep the local test server quiet."""

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}', requests, redirect
        finally:
            server.shutdown()
            thread.join()


def test_benchmark_posts_model_and_reads_solver_measurements(benchmark_server):
    """Keep the real HTTP request and solver-result contract intact."""
    url, requests, _ = benchmark_server
    payload = model('chain', 2)
    result = sample(payload, url)
    assert requests == [('/api/calculate', 'application/json', payload)]
    assert result['model_stats']['variables'] == len(payload['variables'])
    assert result['request_bytes'] == len(json.dumps(payload, separators=(',', ':')).encode())
    assert result['total_ms'] >= 0


@pytest.mark.parametrize('destination', ['http://127.0.0.1:1/other', 'ftp://127.0.0.1:1/other'])
def test_benchmark_does_not_follow_redirects(benchmark_server, destination):
    """A redirect must fail without measuring or contacting another endpoint."""
    url, requests, redirect = benchmark_server
    redirect.append(destination)
    with pytest.raises(ValueError, match='must not redirect'):
        sample(model('chain', 2), url)
    assert len(requests) == 1
