"""One binary sensor per named screen: on while its screensaver is shown (see screens.py)."""

from __future__ import annotations

from homeassistant.components.binary_sensor import BinarySensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN
from .screens import SIGNAL, Screens, screens


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    sc = screens(hass)
    if sc is None:
        return
    sc.add_entity = lambda screen_id: async_add_entities([ScreensaverSensor(sc, screen_id)])
    entry.async_on_unload(lambda: setattr(sc, "add_entity", None))
    async_add_entities(ScreensaverSensor(sc, screen_id) for screen_id in sc.names)


class ScreensaverSensor(BinarySensorEntity):
    _attr_has_entity_name = True
    _attr_translation_key = "screensaver"
    _attr_should_poll = False

    def __init__(self, sc: Screens, screen_id: str) -> None:
        self._sc = sc
        self._id = screen_id
        self._attr_unique_id = f"{screen_id}_screensaver"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, screen_id)}, name=sc.names.get(screen_id), manufacturer="HausPanel", model="Screen"
        )

    @property
    def available(self) -> bool:
        return self._sc.available(self._id)

    @property
    def is_on(self) -> bool | None:
        return self._sc.saver.get(self._id)

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, f"{SIGNAL}_{self._id}", self._update))

    @callback
    def _update(self) -> None:
        self.async_write_ha_state()
