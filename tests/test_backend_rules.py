"""Backend part of "Rules for everyone" (A95): run with Home Assistant's Python, e.g.
.venv-ha/bin/python -m unittest tests/test_backend_rules.py

The websocket handlers run against fake settings stores and a fake connection, without a running Home Assistant.
"""

import asyncio
import copy
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "custom_components"))

import hauspanel as hp  # noqa: E402

RULES = {"exclude": ["camera.garden"], "off": ["locks"]}


class FakeStore:
    def __init__(self, data, user_id=None):
        self.data = data
        self.user_id = user_id
        self.revision = 0
        self.removed = False

    async def async_save(self, data):
        self.data = data
        self.revision += 1

    async def async_remove(self):
        self.removed = True


class FakeUser:
    def __init__(self, uid, admin):
        self.id = uid
        self.is_admin = admin


class FakeConnection:
    def __init__(self, admin, uid="u1"):
        self.user = FakeUser(uid, admin)
        self.results = []

    def send_result(self, msg_id, result=None):
        self.results.append(result)

    def send_error(self, msg_id, code, message):
        self.results.append({"error": code})


class FakeHass:
    def __init__(self, ps):
        self.data = {hp.DOMAIN: ps}


def run(handler, hass, conn, msg):
    asyncio.run(handler.__wrapped__(hass, conn, {"id": 1, "panel": hp.PANEL_URL, **msg}))
    return conn.results[-1]


def setup(personal=None, user="u1"):
    shared = FakeStore({"look": {"accent": "sea"}, "adminRules": copy.deepcopy(RULES)})
    ps = hp.PanelSettings({hp.PANEL_URL: shared})
    ps.personal[(hp.PANEL_URL, user)] = FakeStore(personal, user) if personal is not None else None
    return FakeHass(ps), ps, shared


class PureTest(unittest.TestCase):
    def test_with_rules_takes_the_shared_ones(self):
        self.assertEqual(hp.with_rules({"a": 1, "adminRules": {"off": []}}, {"adminRules": RULES}), {"a": 1, "adminRules": RULES})
        self.assertEqual(hp.with_rules({"a": 1, "adminRules": RULES}, {}), {"a": 1})

    def test_split_rules(self):
        sent = {"a": 1, "adminRules": {"exclude": [], "off": []}}
        self.assertEqual(hp.split_rules(sent, {"adminRules": RULES}, True), ({"a": 1}, {"exclude": [], "off": []}))
        self.assertEqual(hp.split_rules(sent, {"adminRules": RULES}, False), ({"a": 1}, RULES))
        self.assertEqual(hp.split_rules({"a": 1}, {"adminRules": RULES}, False), ({"a": 1}, RULES))
        self.assertEqual(hp.split_rules({"a": 1}, {"adminRules": RULES}, True), ({"a": 1}, RULES), "left out: they stay")
        self.assertEqual(hp.split_rules({"a": 1, "adminRules": None}, {"adminRules": RULES}, True), ({"a": 1}, None))


class SaveTest(unittest.TestCase):
    def test_non_admin_cannot_drop_or_change_the_rules(self):
        hass, ps, shared = setup()
        conn = FakeConnection(admin=False)
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {"accent": "teal"}}})
        self.assertEqual(shared.data, {"look": {"accent": "teal"}, "adminRules": RULES})
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRules": {"exclude": [], "off": []}}})
        self.assertEqual(shared.data["adminRules"], RULES)

    def test_admin_changes_and_removes_them(self):
        hass, ps, shared = setup()
        conn = FakeConnection(admin=True)
        new = {"exclude": [], "off": ["energy"]}
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRules": new}})
        self.assertEqual(shared.data["adminRules"], new)
        # Left out (an older frontend on some screen): the rules stay.
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}}})
        self.assertEqual(shared.data["adminRules"], new)
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRules": None}})
        self.assertNotIn("adminRules", shared.data)

    def test_personal_copy_never_keeps_rules(self):
        hass, ps, shared = setup(personal={"look": {"accent": "rose"}})
        conn = FakeConnection(admin=False)
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {"accent": "teal"}, "adminRules": {"exclude": [], "off": []}}})
        own = ps.personal[(hp.PANEL_URL, "u1")]
        self.assertEqual(own.data, {"look": {"accent": "teal"}})
        self.assertEqual(shared.data["adminRules"], RULES)
        self.assertEqual(shared.revision, 0)
        # What the screen loads: the own copy with the shared rules.
        got = run(hp.ws_settings_get, hass, conn, {})
        self.assertEqual(got["settings"], {"look": {"accent": "teal"}, "adminRules": RULES})
        self.assertTrue(got["personal"])

    def test_admin_with_personal_copy_changes_the_shared_rules(self):
        hass, ps, shared = setup(personal={"look": {}})
        conn = FakeConnection(admin=True)
        new = {"exclude": ["lock.front"], "off": []}
        run(hp.ws_settings_save, hass, conn, {"settings": {"look": {}, "adminRules": new}})
        self.assertEqual(shared.data["adminRules"], new)
        self.assertNotIn("adminRules", ps.personal[(hp.PANEL_URL, "u1")].data)


class PersonalTest(unittest.TestCase):
    def test_switching_to_own_settings_keeps_the_rules(self):
        hass, ps, shared = setup()
        conn = FakeConnection(admin=False)
        # SettingsStore needs Home Assistant's storage; a fake that remembers what it saved stands in.
        orig = hp.SettingsStore
        hp.SettingsStore = lambda hass, panel, user_id=None: FakeStore({}, user_id)
        try:
            got = run(hp.ws_settings_personal, hass, conn, {"enabled": True})
        finally:
            hp.SettingsStore = orig
        own = ps.personal[(hp.PANEL_URL, "u1")]
        self.assertNotIn("adminRules", own.data)
        self.assertEqual(own.data["look"], {"accent": "sea"})
        self.assertEqual(got["settings"]["adminRules"], RULES)
        self.assertTrue(got["personal"])
        got = run(hp.ws_settings_personal, hass, conn, {"enabled": False})
        self.assertEqual(got["settings"]["adminRules"], RULES)
        self.assertFalse(got["personal"])


if __name__ == "__main__":
    unittest.main()
