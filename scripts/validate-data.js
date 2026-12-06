#!/usr/bin/env node
"use strict";

/**
 * Dependency-free check for data.json against schema/dashboard.schema.json.
 *
 *   node scripts/validate-data.js
 *   node scripts/validate-data.js path/to/data.json
 *
 * Exit 0 when the file matches the schema and the extra dashboard rules.
 * Exit 1 with a path for every problem. A self-test of this script runs first.
 *
 * The subset of JSON Schema implemented here is exactly what
 * schema/dashboard.schema.json uses: type, required, properties,
 * additionalProperties: false, items, enum, minimum, maximum, minLength,
 * maxLength, minItems, maxItems, pattern, format (date and date-time),
 * and local "#/$defs/Name" refs.
 */

const fs = require("fs");
const path = require("path");

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TRAVELER_FIELDS = ["city", "atHome", "label", "countdown", "returnDate", "note"];

function isISODate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function weekdayOf(dateStr) {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

function isISODateTime(value) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) return false;
  if (!isISODate(match[1])) return false;
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  const second = Number(match[4]);
  if (hour > 23 || minute > 59 || second > 60) return false;
  return !Number.isNaN(Date.parse(value));
}

function typeOk(type, value) {
  const types = Array.isArray(type) ? type : [type];
  return types.some((name) => {
    if (name === "null") return value === null;
    if (name === "string") return typeof value === "string";
    if (name === "boolean") return typeof value === "boolean";
    if (name === "integer") return typeof value === "number" && Number.isInteger(value);
    if (name === "number") return typeof value === "number" && Number.isFinite(value);
    if (name === "array") return Array.isArray(value);
    if (name === "object") {
      return value !== null && typeof value === "object" && !Array.isArray(value);
    }
    return false;
  });
}

function validateNode(schema, data, pointer, root, errors) {
  if (errors.length > 40) return;
  if (schema.$ref) {
    if (!schema.$ref.startsWith("#/$defs/")) {
      errors.push(`${pointer} uses an unsupported $ref`);
      return;
    }
    const name = schema.$ref.slice("#/$defs/".length);
    const target = root.$defs && root.$defs[name];
    if (!target) {
      errors.push(`missing $defs/${name}`);
      return;
    }
    validateNode(target, data, pointer, root, errors);
    return;
  }

  if (schema.type && !typeOk(schema.type, data)) {
    const expected = Array.isArray(schema.type) ? schema.type.join(" or ") : schema.type;
    errors.push(`${pointer || "/"} should be ${expected}`);
    return;
  }

  if (data === null || data === undefined) return;

  if (typeof data === "string") {
    if (schema.minLength != null && data.length < schema.minLength) {
      errors.push(`${pointer} is shorter than ${schema.minLength}`);
    }
    if (schema.maxLength != null && data.length > schema.maxLength) {
      errors.push(`${pointer} is longer than ${schema.maxLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(data)) {
      errors.push(`${pointer} does not match ${schema.pattern}`);
    }
    if (schema.format === "date" && !isISODate(data)) {
      errors.push(`${pointer} is not a calendar date`);
    }
    if (schema.format === "date-time" && !isISODateTime(data)) {
      errors.push(`${pointer} is not an ISO-8601 date-time`);
    }
  }

  if (typeof data === "number") {
    if (schema.minimum != null && data < schema.minimum) {
      errors.push(`${pointer} is below ${schema.minimum}`);
    }
    if (schema.maximum != null && data > schema.maximum) {
      errors.push(`${pointer} is above ${schema.maximum}`);
    }
  }

  if (schema.enum && !schema.enum.includes(data)) {
    errors.push(`${pointer} should be one of ${schema.enum.join(", ")}`);
  }

  if (Array.isArray(data)) {
    if (schema.minItems != null && data.length < schema.minItems) {
      errors.push(`${pointer} needs at least ${schema.minItems} item(s)`);
    }
    if (schema.maxItems != null && data.length > schema.maxItems) {
      errors.push(`${pointer} has more than ${schema.maxItems} items`);
    }
    if (schema.items) {
      for (let i = 0; i < data.length; i += 1) {
        validateNode(schema.items, data[i], `${pointer}/${i}`, root, errors);
      }
    }
  }

  if (data && typeof data === "object" && !Array.isArray(data)) {
    if (schema.required) {
      for (const key of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(data, key)) {
          errors.push(`${pointer}/${key} is required`);
        }
      }
    }
    if (schema.properties) {
      if (schema.additionalProperties === false) {
        for (const key of Object.keys(data)) {
          if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) {
            errors.push(`${pointer}/${key} is not allowed`);
          }
        }
      }
      for (const key of Object.keys(schema.properties)) {
        if (Object.prototype.hasOwnProperty.call(data, key)) {
          validateNode(schema.properties[key], data[key], `${pointer}/${key}`, root, errors);
        }
      }
    }
  }
}

function privacyWalk(value, pointer, key, errors) {
  if (errors.length > 40) return;
  if (typeof value === "string") {
    if (key === "$schema") return;
    if (value.includes("@")) errors.push(`${pointer} must not contain an email address`);
    if (/https?:\/\//i.test(value) || /\bwww\./i.test(value)) {
      errors.push(`${pointer} must not contain a web address`);
    }
    if (/[\u0000-\u001F]/.test(value)) errors.push(`${pointer} must be a single line`);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      privacyWalk(value[i], `${pointer}/${i}`, String(i), errors);
    }
    return;
  }
  if (value && typeof value === "object") {
    for (const child of Object.keys(value)) {
      privacyWalk(value[child], `${pointer}/${child}`, child, errors);
    }
  }
}

function checkDashboard(data, errors) {
  const ids = new Set();
  for (const scenario of data.demo.scenarios) {
    if (ids.has(scenario.id)) errors.push(`/demo/scenarios id ${scenario.id} is duplicated`);
    ids.add(scenario.id);
  }

  if (data.demo.showSwitcher) {
    if (!data.demo.scenarios.length) {
      errors.push("/demo/scenarios must include a scenario when showSwitcher is true");
    }
    if (!ids.has(data.demo.activeId)) {
      errors.push("/demo/activeId must match a scenario id");
    }
    const active = data.demo.scenarios.find((item) => item.id === data.demo.activeId);
    if (active) {
      for (const field of TRAVELER_FIELDS) {
        if (active[field] !== data.traveler[field]) {
          errors.push(
            `/demo/scenarios/${active.id}/${field} must match /traveler/${field}`,
          );
        }
      }
    }
  } else if (data.demo.activeId && !ids.has(data.demo.activeId)) {
    errors.push("/demo/activeId must be empty or match a scenario id");
  }

  data.events.forEach((event, index) => {
    if (weekdayOf(event.date) !== event.weekday) {
      errors.push(
        `/events/${index}/weekday should be ${weekdayOf(event.date)} for ${event.date}`,
      );
    }
  });

  if (data.weather.todayLowF > data.weather.todayHighF) {
    errors.push("/weather/todayLowF is higher than todayHighF");
  }
  data.weather.forecast.forEach((day, index) => {
    if (weekdayOf(day.date) !== day.weekday) {
      errors.push(
        `/weather/forecast/${index}/weekday should be ${weekdayOf(day.date)} for ${day.date}`,
      );
    }
    if (day.lowF > day.highF) {
      errors.push(`/weather/forecast/${index}/lowF is higher than highF`);
    }
  });

  privacyWalk(data, "", null, errors);
}

function selfTest() {
  const schema = {
    $defs: {
      child: {
        type: "object",
        additionalProperties: false,
        required: ["n"],
        properties: { n: { type: "integer", minimum: 0, maximum: 2 } },
      },
    },
    type: "object",
    additionalProperties: false,
    required: ["name"],
    properties: {
      name: { type: "string", minLength: 1, maxLength: 4, pattern: "^[A-Z]+$" },
      nick: { type: ["string", "null"], maxLength: 4 },
      day: { type: "string", format: "date", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      kids: { type: "array", maxItems: 2, items: { $ref: "#/$defs/child" } },
      kind: { type: "string", enum: ["a", "b"] },
    },
  };

  function errorsFor(value) {
    const errors = [];
    validateNode(schema, value, "", schema, errors);
    return errors;
  }

  const ok = errorsFor({ name: "AB", nick: null, day: "2026-12-06", kids: [{ n: 1 }], kind: "a" });
  if (ok.length) throw new Error(`self-test accepted case failed: ${ok.join("; ")}`);

  if (!errorsFor({}).length) throw new Error("self-test missed a missing required field");
  if (!errorsFor({ name: "AB", extra: 1 }).length) throw new Error("self-test missed an extra field");
  if (!errorsFor({ name: "ab" }).length) throw new Error("self-test missed a pattern failure");
  if (!errorsFor({ name: "AB", day: "2026-02-31" }).length) throw new Error("self-test missed a bad date");
  if (!errorsFor({ name: "AB", kids: [{ n: 9 }] }).length) throw new Error("self-test missed a $ref maximum");
  if (!errorsFor({ name: "AB", kind: "c" }).length) throw new Error("self-test missed an enum");

  const privacy = [];
  privacyWalk({ note: "write me at pat@example.com" }, "", null, privacy);
  if (!privacy.length) throw new Error("self-test missed an email");
  const links = [];
  privacyWalk({ note: "see https://example.com/secret" }, "", null, links);
  if (!links.length) throw new Error("self-test missed a url");

  const mismatch = [];
  checkDashboard(
    {
      demo: {
        showSwitcher: true,
        activeId: "home",
        scenarios: [
          {
            id: "home",
            city: "Denver",
            atHome: true,
            label: "Home",
            countdown: "Home tonight",
            returnDate: "2026-12-06",
            note: "Hello",
          },
        ],
      },
      traveler: {
        city: "Denver",
        atHome: false,
        label: "Home",
        countdown: "Home tonight",
        returnDate: "2026-12-06",
        note: "Hello",
      },
      events: [
        {
          date: "2026-12-06",
          weekday: "Mon",
        },
      ],
      weather: {
        todayLowF: 40,
        todayHighF: 10,
        forecast: [{ date: "2026-12-07", weekday: "Sun", lowF: 1, highF: 2 }],
      },
    },
    mismatch,
  );
  const joined = mismatch.join("\n");
  if (!joined.includes("atHome")) throw new Error("self-test missed a traveler mismatch");
  if (!joined.includes("weekday")) throw new Error("self-test missed a weekday mismatch");
  if (!joined.includes("todayLowF")) throw new Error("self-test missed a low/high mismatch");
}

function loadJson(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new Error(`could not read ${file}: ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error.message}`);
  }
}

function main() {
  try {
    selfTest();
  } catch (error) {
    console.error(`validator self-test failed: ${error.message}`);
    process.exit(1);
  }

  const root = path.join(__dirname, "..");
  const arg = process.argv[2];
  const dataPath = arg ? path.resolve(arg) : path.join(root, "data.json");
  const schemaPath = path.join(root, "schema", "dashboard.schema.json");

  let data;
  let schema;
  try {
    data = loadJson(dataPath);
    schema = loadJson(schemaPath);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  const errors = [];
  validateNode(schema, data, "", schema, errors);
  if (!errors.length) checkDashboard(data, errors);

  if (errors.length) {
    console.error(`${dataPath} is not valid:`);
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }

  console.log(`valid: ${dataPath}`);
}

main();
