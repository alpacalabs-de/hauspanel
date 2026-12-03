"""The panel addresses (A169, #113): run with Home Assistant's Python, e.g.
.venv-ha/bin/python -m unittest tests/test_panels.py

Reads the source of __init__.py rather than starting Home Assistant: what matters here is which
address each panel is registered at, and that the names the stored settings hang on did not change.
"""

import ast
import io
import os
import re
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
CC = os.path.join(HERE, "..", "custom_components", "hauspanel")


def source(name):
    with io.open(os.path.join(CC, name), encoding="utf-8") as f:
        return f.read()


def const(name):
    """A plain string constant out of const.py."""
    tree = ast.parse(source("const.py"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Constant):
            for t in node.targets:
                if isinstance(t, ast.Name) and t.id == name:
                    return node.value.value
    return None


class PanelAddresses(unittest.TestCase):
    def test_mobilepanel_moved_but_keeps_its_name(self):
        # The address people see changed; the name everything inside hangs on did not (#113).
        self.assertEqual(const("PHONE_PANEL_PATH"), "mobilepanel")
        self.assertEqual(const("PHONE_PANEL_URL"), "iphonepanel")

    def test_both_addresses_are_registered(self):
        src = source("__init__.py")
        self.assertEqual(src.count("frontend_url_path=PHONE_PANEL_PATH"), 1)
        self.assertEqual(src.count("frontend_url_path=PHONE_PANEL_URL"), 1)
        # Both go away again when the integration is removed.
        self.assertIn("frontend.async_remove_panel(hass, PHONE_PANEL_PATH)", src)
        self.assertIn("frontend.async_remove_panel(hass, PHONE_PANEL_URL)", src)

    def test_the_old_address_forwards_and_stays_out_of_the_sidebar(self):
        src = source("__init__.py")
        start = src.index("frontend_url_path=PHONE_PANEL_URL")
        block = src[start:src.index(")", src.index('"moved_to"', start))]
        # It tells the page where to go …
        self.assertIn('"moved_to": PHONE_PANEL_PATH', block)
        # … and it has no sidebar entry of its own, or the MobilePanel would be listed twice.
        self.assertNotIn("sidebar_title", block)
        self.assertNotIn("sidebar_icon", block)

    def test_the_stored_settings_are_not_migrated(self):
        src = source("__init__.py")
        # The websocket commands and the storage keys still go by the internal names, so no settings
        # move anywhere: the new address alone would otherwise start an empty MobilePanel.
        self.assertIn("PANELS = (PANEL_URL, PHONE_PANEL_URL, SECURITY_PANEL_URL)", src)
        line = [l for l in src.splitlines() if l.startswith("PANELS = ")][0]
        self.assertNotIn("PHONE_PANEL_PATH", line)

    def test_both_addresses_need_the_same_admin_setting(self):
        src = source("__init__.py")
        self.assertEqual(src.count("require_admin=admin[PHONE_PANEL_URL]"), 2)


if __name__ == "__main__":
    unittest.main()
