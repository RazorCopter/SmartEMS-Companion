from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from companion_collector.bms_calibration import describe, find_episodes, sync_calibration_events

T0 = datetime(2026, 12, 24, 20, 11, 8, tzinfo=timezone.utc)


def jump(minutes, prev_soc, soc, watts=0.0, gap_s=5):
    t = T0 + timedelta(minutes=minutes)
    return (t - timedelta(seconds=gap_s), t, prev_soc, soc, watts, watts)


def test_the_night_of_25_december_is_one_episode():
    rows = [jump(0, 65, 70), jump(146, 70, 80), jump(149, 80, 90), jump(232, 90, 94), jump(233, 94, 98)]
    (ep,) = find_episodes(rows)
    assert (ep.soc_from, ep.soc_to, ep.jumps) == (65, 98, 5)
    title, detail = describe(ep)
    assert title == "Calibrazione BMS: SOC da 65% a 98%"
    assert "+33 punti in 5 scatti tra le 21:11 e le 01:04" in detail


def test_distant_or_opposite_jumps_are_separate():
    assert len(find_episodes([jump(0, 58, 65), jump(600, 65, 70)])) == 2
    assert len(find_episodes([jump(0, 90, 95), jump(10, 95, 85)])) == 2


def test_changes_explained_by_energy_or_after_a_hole_are_ignored():
    # 2560 W for five minutes are about 2 points of 10.24 kWh, so a change of 3 leaves only 1.
    assert find_episodes([jump(0, 50, 53, watts=2560, gap_s=300)]) == []
    assert find_episodes([jump(0, 20, 60, gap_s=3600)]) == []


class FakeSession:
    """Answers the two queries of the sync from lists, keeping what was added."""

    def __init__(self, rows):
        self.rows, self.events = rows, []

    async def execute(self, statement, params=None):
        if params is None:
            return SimpleNamespace(scalars=lambda: list(self.events))
        rows = [r for r in self.rows if r[1] >= params["since"]]
        return SimpleNamespace(fetchall=lambda: rows)

    def add(self, event):
        self.events.append(event)


async def test_rescans_extend_the_same_event_and_keep_its_beginning():
    session = FakeSession([jump(0, 65, 70), jump(146, 70, 80)])
    everything = T0 - timedelta(days=30)
    assert await sync_calibration_events(session, "d", everything) == 1
    assert await sync_calibration_events(session, "d", everything) == 0
    # A later scan whose window starts after the first jump.
    session.rows.append(jump(149, 80, 90))
    assert await sync_calibration_events(session, "d", T0 + timedelta(minutes=147)) == 0
    (event,) = session.events
    assert event.title == "Calibrazione BMS: SOC da 65% a 90%"
    assert event.occurred_at == jump(0, 65, 70)[1]
