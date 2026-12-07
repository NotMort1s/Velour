import json
import os
from pathlib import Path
import subprocess
import sys
import time

from uav_downloader.core import task_service
from uav_downloader.entrypoints.workbench import Workbench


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


def test_workbench_controls_admission_and_preserves_paused_jobs(tmp_path, monkeypatch):
    monkeypatch.setenv('APPDATA', str(tmp_path / 'roaming'))
    monkeypatch.setenv('LOCALAPPDATA', str(tmp_path / 'local'))
    app = Workbench(tmp_path)
    url = 'https://supjav.com/123.html'
    dispatched = []
    monkeypatch.setattr(app.service.manager, '_start_download_thread', dispatched.append)

    def act(action, *ids):
        return app.execute('tasks.action', {'action': action, 'ids': list(ids)})

    def row():
        return app.execute('tasks.snapshot', {})['rows'][0]

    try:
        assert app.execute('tasks.add', {'urls': [url]})[0]['status'] == 'accepted'
        saved = row()
        assert saved['action'] == 'start' and not dispatched

        with monkeypatch.context() as patch:
            def reject(_destination):
                raise ValueError('模拟剩余空间不足')

            patch.setattr(task_service.TaskService, '_prepare_destination', staticmethod(reject))
            blocked, = act('start', saved['id'])
            assert blocked['error'] == '模拟剩余空间不足' and not dispatched
            assert row()['action'] == 'start'

        assert act('start', saved['id'])[0]['accepted']
        download, = dispatched
        app.service.manager._set_context_state(download, '下載中')
        assert row()['action'] == 'pause'
        act('pause_all')
        app.service.manager._complete_download(download, '已取消')
        download.stop.finish()

        deadline = time.monotonic() + 3
        while row()['state'] == '暫停中' and time.monotonic() < deadline:
            time.sleep(.01)
        assert row()['action'] == 'resume'
        assert app.snapshot()['paused']
        act('resume_dispatch')
        assert not app.snapshot()['paused']
        assert row()['action'] == 'resume' and dispatched == [download]

        with monkeypatch.context() as patch:
            patch.setattr(task_service, 'download_space_warning', lambda path: '模拟剩余空间不足')
            blocked, = act('resume', saved['id'])
            assert blocked['error'] == '模拟剩余空间不足' and dispatched == [download]
        assert act('resume', saved['id'])[0]['accepted']
        assert len(dispatched) == 2
        resumed = dispatched[-1]
        app.service.manager._complete_download(resumed, '已下載', progress=100)
        resumed.stop.finish()
        assert row()['complete']
    finally:
        for task in dispatched:
            task.stop.finish()
        assert app.execute('app.shutdown', {})['saved']
