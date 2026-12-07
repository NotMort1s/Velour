import json
import os
from pathlib import Path
import subprocess
import sys


def test_workbench_isolated_round_trip(tmp_path):
    profile = tmp_path / 'preview'
    normal = tmp_path / 'normal'
    url = 'https://hanime1.me/watch?v=409355'
    source = Path(__file__).resolve().parents[1] / 'src'

    def request(identifier, method, **params):
        return dict(id=identifier, method=method, params=params)

    def exchange(*requests):
        result = subprocess.run(
            [sys.executable, '-m', 'uav_downloader.entrypoints.workbench', '--profile', str(profile)],
            input=''.join(json.dumps(message) + '\n' for message in requests).encode('utf-8'),
            env={**os.environ, 'PYTHONPATH': str(source), 'APPDATA': str(normal)},
            capture_output=True, timeout=25, check=True,
        )
        return [json.loads(line) for line in result.stdout.splitlines()]

    hello = request(1, 'hello', protocol=1)
    add = request(2, 'tasks.add', urls=[url, 'https://example.invalid/'], start=False)
    invalid, connected, staged, replayed, closed = exchange(
        request(0, 'hello', protocol=9), hello, add, add, request(3, 'app.shutdown'))
    assert invalid.get('error')
    assert Path(connected['result']['profile']) == profile
    assert staged == replayed
    assert [item['status'] for item in staged['result']] == ['accepted', 'unsupported']
    assert closed['result']['saved']
    _, reopened, duplicate, _ = exchange(
        hello, request(2, 'tasks.snapshot'), request(3, 'tasks.add', urls=[url]),
        request(4, 'app.shutdown'))
    row, = reopened['result']['rows']
    assert row['url'] == url and row['action'] == 'start'
    assert duplicate['result'][0]['status'] == 'duplicate'
    assert not normal.exists()
