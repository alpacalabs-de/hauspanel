"""The screen sensors (screens.py): run with Home Assistant's Python, e.g.
.venv-ha/bin/python -m unittest tests/test_screens.py

The websocket handlers run against a fake store and a fake connection, without a running Home Assistant.
"""

import asyncio
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "custom_components"))

from hauspanel import screens as scr  # noqa: E402

ID = "a1b2c3d4e5f60718"


class FakeStore:
    def __init__(self, data=None):
        self.data = data
        self.saves = 0

    async def async_load(self):
        return self.data

    async def async_save(self, data):
        self.data = data
        self.saves += 1


class FakeConnection:
    def __init__(self):
        self.results = []
        self.subscriptions = {}

    def send_result(self, msg_id, result=None):
        self.results.append(("ok", result))

    def send_error(self, msg_id, code, message):
        self.results.append(("error", code))

    def close(self):
        # What Home Assistant does when the websocket goes away: end every subscription.
        for unsub in self.subscriptions.values():
            unsub()
        self.subscriptions.clear()


class FakeHass:
    def __init__(self):
        self.data = {}

    def verify_event_loop_thread(self, what):
        pass


def setup(data=None):
    hass = FakeHass()
    sc = scr.Screens(hass, FakeStore(data))
    asyncio.run(sc.async_load())
    hass.data[scr.DATA] = sc
    added = []
    sc.add_entity = added.append
    return hass, sc, added


def subscribe(hass, conn, msg_id=1, screen_id=ID, name="Hall"):
    msg = {"id": msg_id, "type": "hauspanel/screen/subscribe", "screen_id": screen_id, "name": name}
    asyncio.run(scr.ws_screen_subscribe.__wrapped__(hass, conn, msg))
    return conn.results[-1]


def state(hass, conn, on, screen_id=ID):
    scr.ws_screen_state(hass, conn, {"id": 9, "type": "hauspanel/screen/state", "screen_id": screen_id, "saver": on})
    return conn.results[-1]


class ScreensTest(unittest.TestCase):
    def test_a_named_screen_gets_a_sensor_that_follows_its_connection(self):
        hass, sc, added = setup()
        conn = FakeConnection()
        self.assertEqual(subscribe(hass, conn), ("ok", None))
        self.assertEqual(added, [ID])
        self.assertEqual(sc._store.data, {"screens": {ID: "Hall"}})
        self.assertTrue(sc.available(ID))
        self.assertIsNone(sc.saver.get(ID), "unknown until the screen says")
        state(hass, conn, True)
        self.assertTrue(sc.saver[ID])
        conn.close()
        self.assertFalse(sc.available(ID), "page closed: unavailable, not stuck on")

    def test_two_tabs_on_one_screen(self):
        hass, sc, _ = setup()
        a, b = FakeConnection(), FakeConnection()
        subscribe(hass, a)
        subscribe(hass, b)
        a.close()
        self.assertTrue(sc.available(ID))
        b.close()
        self.assertFalse(sc.available(ID))

    def test_after_a_restart_known_screens_are_back_unavailable(self):
        hass, sc, added = setup({"screens": {ID: "Hall"}})
        self.assertEqual(sc.names, {ID: "Hall"})
        self.assertFalse(sc.available(ID))
        subscribe(hass, FakeConnection())
        self.assertEqual(added, [], "known already: no second sensor")

    def test_rename_is_kept(self):
        hass, sc, _ = setup({"screens": {ID: "Hall"}})
        renamed = []
        sc._rename_device = lambda i, n: renamed.append((i, n))
        subscribe(hass, FakeConnection(), name="Kitchen")
        self.assertEqual(sc.names[ID], "Kitchen")
        self.assertEqual(renamed, [(ID, "Kitchen")])

    def test_state_for_an_unknown_screen_is_refused(self):
        hass, sc, _ = setup()
        self.assertEqual(state(hass, FakeConnection(), True), ("error", "unknown_screen"))

    def test_state_before_the_subscription_is_back_still_counts(self):
        hass, sc, _ = setup({"screens": {ID: "Hall"}})
        conn = FakeConnection()
        state(hass, conn, True)
        subscribe(hass, conn)
        self.assertTrue(sc.saver[ID])

    def test_limit_on_screens(self):
        hass, sc, added = setup({"screens": {f"{i:016x}": f"S{i}" for i in range(scr.MAX_SCREENS)}})
        self.assertEqual(subscribe(hass, FakeConnection()), ("error", "too_many"))
        self.assertEqual(added, [])
        self.assertEqual(subscribe(hass, FakeConnection(), screen_id=f"{0:016x}", name="S0"), ("ok", None), "a known one still opens")

    def test_forget(self):
        hass, sc, _ = setup({"screens": {ID: "Hall"}})
        asyncio.run(sc.async_forget(ID))
        self.assertEqual(sc._store.data, {"screens": {}})

    def test_ids_and_names_are_checked(self):
        import voluptuous as vol
        for bad in ("short", "UPPERCASE1234567", "a/b0000000000000", "x" * 41):
            with self.assertRaises(vol.Invalid, msg=bad):
                scr.SCREEN_ID(bad)
        with self.assertRaises(vol.Invalid):
            scr.NAME("   ")
        with self.assertRaises(vol.Invalid):
            scr.NAME("x" * 61)
        self.assertEqual(scr.NAME("  Hall "), "Hall")


if __name__ == "__main__":
    unittest.main()
