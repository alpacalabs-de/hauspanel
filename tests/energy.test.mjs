// Biggest consumers (#50): "Not measured separately" takes each device off once, also when Home Assistant's
// energy settings list one as part of another (included_in_stat).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { notMeasured } = await import(LIB + "energy.js");

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test("without included_in_stat every device is taken off, as before", () => {
  near(notMeasured(20, [{ id: "sensor.heat_pump", kwh: 8 }, { id: "sensor.oven", kwh: 3, parent: null }]), 9);
  near(notMeasured(5, []), 5);
});

test("a device that is part of another one in the list is not taken off a second time", () => {
  // The kitchen circuit (10 kWh) holds the oven (3 kWh) and the dishwasher (2 kWh); the heat pump stands alone.
  const devices = [
    { id: "sensor.kitchen_circuit", kwh: 10 },
    { id: "sensor.oven", kwh: 3, parent: "sensor.kitchen_circuit" },
    { id: "sensor.dishwasher", kwh: 2, parent: "sensor.kitchen_circuit" },
    { id: "sensor.heat_pump", kwh: 6 },
  ];
  near(notMeasured(20, devices), 4);
  // Nested twice: the oven's light under the oven counts with the circuit too.
  near(notMeasured(20, [...devices, { id: "sensor.oven_light", kwh: 0.5, parent: "sensor.oven" }]), 4);
});

test("a parent that is not in the list (no use in this stretch) leaves the child to be taken off", () => {
  near(notMeasured(10, [{ id: "sensor.oven", kwh: 3, parent: "sensor.kitchen_circuit" }]), 7);
  near(notMeasured(10, [{ id: "sensor.oven", kwh: 3, parent: "sensor.oven" }]), 7, "itself as parent is no parent");
});
