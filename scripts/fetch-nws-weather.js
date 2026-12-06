#!/usr/bin/env node
"use strict";

/**
 * Rewrite the weather block in data.json from the US National Weather Service.
 * The home point comes from data.json (latitude, longitude, and the NWS grid).
 * Traveler, dinner, events, and the demo switcher are left alone.
 *
 *   node scripts/fetch-nws-weather.js
 *   node scripts/fetch-nws-weather.js --dry-run
 *
 * The National Weather Service asks clients to send a User-Agent and to follow
 * the forecast URL returned by the points API. This script does both.
 * api.weather.gov is free and does not require a key. It serves US locations.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const DATA_PATH = path.join(ROOT, "data.json");
const USER_AGENT =
  "grok-bot-family-dashboard/1.0 (demo; +https://github.com/meetdliu/grok-bot-family-dashboard)";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getJson(url) {
  let lastError = new Error(`NWS request failed for ${url}`);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/geo+json, application/json",
        },
        signal: AbortSignal.timeout(20000),
      });
      if (response.status === 429 || response.status >= 500) {
        lastError = new Error(`NWS ${response.status} for ${url}`);
        await sleep(400 * attempt);
        continue;
      }
      if (!response.ok) {
        throw new Error(`NWS ${response.status} for ${url}`);
      }
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt === 3) break;
      await sleep(400 * attempt);
    }
  }
  throw lastError;
}

function partsInZone(date, timeZone) {
  const parts = {};
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  })
    .formatToParts(date)
    .forEach((part) => {
      parts[part.type] = part.value;
    });
  return parts;
}

function localDate(iso, timeZone) {
  const parts = partsInZone(new Date(iso), timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function isoWithOffset(date, timeZone) {
  const parts = partsInZone(date, timeZone);
  let offset = (parts.timeZoneName || "GMT+00:00").replace(/^GMT|^UTC/, "");
  if (offset === "" || offset === "Z") offset = "+00:00";
  const match = /^([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(offset);
  if (!match) {
    throw new Error(`could not read the offset for ${timeZone} (${parts.timeZoneName})`);
  }
  const hours = match[2].padStart(2, "0");
  const minutes = match[3] || "00";
  let hour = parts.hour;
  if (hour === "24") hour = "00";
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}:${parts.second}${match[1]}${hours}:${minutes}`;
}

function weekdayOf(dateStr) {
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

function toFahrenheit(value, unit) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  if (unit === "C") return Math.round((number * 9) / 5 + 32);
  return Math.round(number);
}

function windMph(text) {
  const raw = String(text || "");
  const nums = raw.match(/\d+(?:\.\d+)?/g);
  if (!nums || !nums.length) return 0;
  const avg = nums.reduce((sum, item) => sum + Number(item), 0) / nums.length;
  const mph = /km/i.test(raw) ? avg * 0.621371 : avg;
  return Math.max(0, Math.round(mph));
}

function popValue(period) {
  const pop = period && period.probabilityOfPrecipitation;
  if (pop && typeof pop.value === "number" && Number.isFinite(pop.value)) {
    return Math.max(0, Math.min(100, Math.round(pop.value)));
  }
  return 0;
}

function humidityValue(period) {
  const humidity = period && period.relativeHumidity;
  if (humidity && typeof humidity.value === "number" && Number.isFinite(humidity.value)) {
    return Math.max(0, Math.min(100, Math.round(humidity.value)));
  }
  return null;
}

function shortCondition(text) {
  const first = String(text || "").split(" then ")[0].replace(/\s+/g, " ").trim();
  if (!first) return "Forecast";
  return first.length > 40 ? first.slice(0, 40).trim() : first;
}

function clip(text, max) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max);
  if (/[.!?]$/.test(slice) && slice.lastIndexOf(" ") > 40) return slice;
  const lastSentence = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
  if (lastSentence >= 40) return slice.slice(0, lastSentence + 1);
  let cut = slice.slice(0, Math.max(0, max - 1));
  const space = cut.lastIndexOf(" ");
  if (space > 40) cut = cut.slice(0, space);
  cut = cut.replace(/[.,;:\s]+$/, "");
  return `${cut}…`;
}

function periodContaining(periods, now) {
  for (const period of periods) {
    const start = Date.parse(period.startTime);
    const end = Date.parse(period.endTime);
    if (Number.isFinite(start) && Number.isFinite(end) && now >= start && now < end) return period;
  }
  return periods[0] || null;
}

function durationMs(iso) {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || "");
  if (!match) return 60 * 60 * 1000;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  return (hours * 3600 + minutes * 60 + seconds) * 1000;
}

function seriesValueAt(series, now) {
  if (!series || !Array.isArray(series.values)) return null;
  for (const sample of series.values) {
    if (typeof sample.value !== "number" || !sample.validTime) continue;
    const [startIso, duration] = String(sample.validTime).split("/");
    const start = Date.parse(startIso);
    if (!Number.isFinite(start)) continue;
    if (now >= start && now < start + durationMs(duration)) return sample.value;
  }
  return null;
}

function buildForecast(periods, timeZone, today) {
  const daytime = periods.filter((period) => period.isDaytime);
  let chosen = daytime.filter((period) => localDate(period.startTime, timeZone) > today);
  if (chosen.length < 4) {
    const todayPeriods = daytime.filter((period) => localDate(period.startTime, timeZone) === today);
    chosen = todayPeriods.concat(chosen);
  }
  if (!chosen.length) chosen = daytime;
  return chosen.slice(0, 4).map((period) => {
    const date = localDate(period.startTime, timeZone);
    const night = periods.find(
      (item) => !item.isDaytime && localDate(item.startTime, timeZone) === date,
    );
    const high = toFahrenheit(period.temperature, period.temperatureUnit);
    let low = night ? toFahrenheit(night.temperature, night.temperatureUnit) : high;
    if (low == null) low = high;
    if (high == null || low == null) return null;
    const highF = Math.max(high, low);
    const lowF = Math.min(high, low);
    return {
      date,
      weekday: weekdayOf(date),
      condition: shortCondition(period.shortForecast),
      highF,
      lowF,
      precipChance: popValue(period),
    };
  }).filter(Boolean);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const raw = fs.readFileSync(DATA_PATH, "utf8");
  const data = JSON.parse(raw);
  const home = data.home || {};
  const timeZone = data.family && data.family.timezone;
  if (typeof home.latitude !== "number" || typeof home.longitude !== "number") {
    throw new Error("home.latitude and home.longitude must be numbers in data.json");
  }
  if (!timeZone) throw new Error("family.timezone is missing from data.json");

  const pointsUrl = `https://api.weather.gov/points/${home.latitude},${home.longitude}`;
  const points = await getJson(pointsUrl);
  const props = points.properties || {};
  if (!props.forecast || !props.gridId) {
    throw new Error("the points response did not include a forecast grid");
  }

  const [forecastDoc, hourlyDoc, gridDoc] = await Promise.all([
    getJson(props.forecast),
    props.forecastHourly ? getJson(props.forecastHourly).catch(() => null) : Promise.resolve(null),
    props.forecastGridData ? getJson(props.forecastGridData).catch(() => null) : Promise.resolve(null),
  ]);

  const periods = (forecastDoc.properties && forecastDoc.properties.periods) || [];
  if (!periods.length) throw new Error("the forecast response had no periods");
  const hourly = (hourlyDoc && hourlyDoc.properties && hourlyDoc.properties.periods) || [];

  const now = Date.now();
  const today = localDate(new Date(now).toISOString(), timeZone);
  const currentForecast = periodContaining(periods, now);
  const currentHour = hourly.length ? periodContaining(hourly, now) : null;
  const current = currentHour || currentForecast;
  if (!current) throw new Error("could not find the current forecast period");

  // Pair the high and low from the same calendar day. Use today's daytime
  // period when it is still in the feed; otherwise the next daytime period.
  // The low is the night that starts on that same local date, which is how
  // the daily forecast rows are paired too.
  const daytimeToday = periods.find(
    (period) => period.isDaytime && localDate(period.startTime, timeZone) === today,
  );
  const dayPeriod = daytimeToday || periods.find((period) => period.isDaytime) || current;
  const dayDate = localDate(dayPeriod.startTime, timeZone);
  const nightPeriod = periods.find(
    (period) => !period.isDaytime && localDate(period.startTime, timeZone) === dayDate,
  );
  let todayHighF = toFahrenheit(dayPeriod.temperature, dayPeriod.temperatureUnit);
  let todayLowF = nightPeriod
    ? toFahrenheit(nightPeriod.temperature, nightPeriod.temperatureUnit)
    : todayHighF;
  if (todayHighF == null) throw new Error("forecast temperature was missing");
  if (todayLowF == null) todayLowF = todayHighF;
  if (todayLowF > todayHighF) {
    const swap = todayHighF;
    todayHighF = todayLowF;
    todayLowF = swap;
  }

  const temperatureF = toFahrenheit(current.temperature, current.temperatureUnit);
  if (temperatureF == null) throw new Error("current temperature was missing");

  const apparentC = gridDoc ? seriesValueAt(gridDoc.properties && gridDoc.properties.apparentTemperature, now) : null;
  const feelsLikeF = apparentC == null ? temperatureF : Math.round((apparentC * 9) / 5 + 32);

  const previous = data.weather || {};
  const humidity = humidityValue(currentHour) ?? humidityValue(currentForecast) ?? previous.humidity ?? null;
  if (humidity == null) throw new Error("humidity was missing from the forecast and from the previous file");

  const tonightSource =
    (currentForecast && !currentForecast.isDaytime && currentForecast) ||
    periods.find((period) => !period.isDaytime) ||
    currentForecast;
  const tonight = clip(
    (tonightSource && (tonightSource.detailedForecast || tonightSource.shortForecast)) || "",
    140,
  );

  const forecast = buildForecast(periods, timeZone, today);
  if (!forecast.length) throw new Error("could not build a daily forecast");

  const stamp = isoWithOffset(new Date(now), timeZone);
  data.home.nwsOffice = props.gridId;
  data.home.nwsGridX = props.gridX;
  data.home.nwsGridY = props.gridY;
  data.updatedAt = stamp;
  data.weather = {
    asOf: stamp,
    source: "nws",
    condition: shortCondition(current.shortForecast),
    temperatureF,
    feelsLikeF,
    humidity,
    windMph: windMph(current.windSpeed),
    todayHighF,
    todayLowF,
    precipChanceToday: popValue(daytimeToday || dayPeriod || current),
    tonight,
    forecast,
  };

  const summary = [
    `${data.home.city} ${props.gridId}/${props.gridX},${props.gridY}`,
    `${data.weather.condition} ${temperatureF}F feels ${feelsLikeF}F`,
    `wind ${data.weather.windMph} mph humidity ${humidity}%`,
    `high ${todayHighF} low ${todayLowF}`,
  ].join(" · ");

  if (dryRun) {
    console.log(summary);
    console.log(JSON.stringify(data.weather, null, 2));
    return;
  }

  const tmp = path.join(os.tmpdir(), `family-dashboard-${process.pid}.json`);
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  const check = spawnSync(process.execPath, [path.join(__dirname, "validate-data.js"), tmp], {
    encoding: "utf8",
  });
  if (check.status !== 0) {
    fs.unlinkSync(tmp);
    process.stderr.write(check.stdout || "");
    process.stderr.write(check.stderr || "");
    throw new Error("refusing to write data.json because validation failed");
  }
  fs.renameSync(tmp, DATA_PATH);
  console.log(`updated weather: ${summary}`);
}

main().catch((error) => {
  console.error(error.message || String(error));
  process.exit(1);
});
