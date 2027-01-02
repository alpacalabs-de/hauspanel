"""The screensaver of a wall screen as a binary sensor, for automations: dim the tablet's backlight through
Fully Kiosk, switch off a light strip beside it, and so on. A web page can't do that itself.

A screen gets its sensor once it has a name (Settings → Screen & effects → In Home Assistant). While HausPanel is open on it,
the screen holds a subscription here and says when the screensaver comes and goes. With no screen holding it
(tablet off, page closed, another dashboard open) the sensor is unavailable, so it never stays on by mistake.
The names are kept in .storage, so the sensors are back after a restart; deleting the device forgets the screen.
"""

from __future__ import annotations

from typing import Any, Callable

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.storage import Store

from .const import DOMAIN

STORAGE_KEY = f"{DOMAIN}.screens"
DATA = f"{DOMAIN}_screens"
SIGNAL = f"{DOMAIN}_screen_changed"
# Any signed-in user can name a screen, so there is a limit to how many there can be.
MAX_SCREENS = 30
SCREEN_ID = vol.All(str, vol.Match(r"^[a-z0-9]{8,40}$"))
NAME = vol.All(str, vol.Strip, vol.Length(min=1, max=60))


class Screens:
    """The named screens (id → name), which of them are open now, and whether their screensaver is up."""

    def __init__(self, hass: HomeAssistant, store: Any = None) -> None:
        self.hass = hass
        self._store = store if store is not None else Store(hass, 1, STORAGE_KEY)
        self.names: dict[str, str] = {}
        self.live: dict[str, int] = {}
        self.saver: dict[str, bool] = {}
        # Set by the binary_sensor platform while it is loaded: adds the sensor of a new screen.
        self.add_entity: Callable[[str], None] | None = None

    async def async_load(self) -> None:
        data = await self._store.async_load() or {}
        self.names = {str(k): str(v) for k, v in (data.get("screens") or {}).items()}

    def available(self, screen_id: str) -> bool:
        return self.live.get(screen_id, 0) > 0

    async def async_open(self, screen_id: str, name: str) -> bool:
        """A screen opened HausPanel (or was renamed). False when it would be one screen too many."""
        new = screen_id not in self.names
        if new and len(self.names) >= MAX_SCREENS:
            return False
        if self.names.get(screen_id) != name:
            self.names[screen_id] = name
            await self._save()
            if not new:
                self._rename_device(screen_id, name)
        self.live[screen_id] = self.live.get(screen_id, 0) + 1
        if new and self.add_entity:
            self.add_entity(screen_id)
        self._changed(screen_id)
        return True

    @callback
    def close(self, screen_id: str) -> None:
        """The page on that screen closed, or lost its connection."""
        left = self.live.get(screen_id, 0) - 1
        if left > 0:
            self.live[screen_id] = left
        else:
            self.live.pop(screen_id, None)
        self._changed(screen_id)

    @callback
    def set_saver(self, screen_id: str, on: bool) -> bool:
        # Kept even before the screen's subscription is back after a reconnect, whichever arrives first.
        if screen_id not in self.names:
            return False
        self.saver[screen_id] = on
        self._changed(screen_id)
        return True

    async def async_forget(self, screen_id: str) -> None:
        """The device was deleted in Home Assistant. Opened again with its name, the screen comes back."""
        self.names.pop(screen_id, None)
        self.saver.pop(screen_id, None)
        await self._save()

    async def _save(self) -> None:
        await self._store.async_save({"screens": self.names})

    @callback
    def _changed(self, screen_id: str) -> None:
        async_dispatcher_send(self.hass, f"{SIGNAL}_{screen_id}")

    @callback
    def _rename_device(self, screen_id: str, name: str) -> None:
        reg = dr.async_get(self.hass)
        device = reg.async_get_device(identifiers={(DOMAIN, screen_id)})
        if device is not None:
            reg.async_update_device(device.id, name=name)


def screens(hass: HomeAssistant) -> Screens | None:
    return hass.data.get(DATA)


@websocket_api.websocket_command(
    {vol.Required("type"): "hauspanel/screen/subscribe", vol.Required("screen_id"): SCREEN_ID, vol.Required("name"): NAME}
)
@websocket_api.async_response
async def ws_screen_subscribe(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> None:
    """A screen with a name is open: its sensor is available until this subscription ends."""
    sc = screens(hass)
    if sc is None:
        connection.send_error(msg["id"], "not_loaded", "HausPanel is not set up")
        return
    screen_id = msg["screen_id"]
    if not await sc.async_open(screen_id, msg["name"]):
        connection.send_error(msg["id"], "too_many", f"At most {MAX_SCREENS} screens")
        return
    connection.subscriptions[msg["id"]] = lambda: sc.close(screen_id)
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): "hauspanel/screen/state", vol.Required("screen_id"): SCREEN_ID, vol.Required("saver"): bool}
)
@callback
def ws_screen_state(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict) -> None:
    """The screensaver of that screen came up (true) or went away (false)."""
    sc = screens(hass)
    if sc is None or not sc.set_saver(msg["screen_id"], msg["saver"]):
        connection.send_error(msg["id"], "unknown_screen", "No screen with that id")
        return
    connection.send_result(msg["id"])


async def async_setup(hass: HomeAssistant) -> None:
    """Once per start, not per entry: the subscriptions of open screens outlive a reload of the entry."""
    sc = Screens(hass)
    await sc.async_load()
    hass.data[DATA] = sc
    websocket_api.async_register_command(hass, ws_screen_subscribe)
    websocket_api.async_register_command(hass, ws_screen_state)
