// Keep endpoint parameters and request limits together so both API flows use the assignment values.
const citySearchEndpoint = "https://geocoding-api.open-meteo.com/v1/search";
const forecastEndpoint = "https://api.open-meteo.com/v1/forecast";
const forecastDays = 7;
const weatherCacheDuration = 30 * 60 * 1000;
const requestTimeout = 20 * 1000;
const currentFields = ["temperature_2m", "apparent_temperature", "relative_humidity_2m",
    "wind_speed_10m", "weather_code", "is_day"];
const dailyFields = ["weather_code", "temperature_2m_max", "temperature_2m_min",
    "precipitation_probability_max"];
// Share the assignment's weather code labels and illustrations across both forecast views.
const weatherConditions = [
    { codes: [0], description: "صاف", icon: "sun" },
    { codes: [1, 2], description: "کمی ابری", icon: "partly-cloudy" },
    { codes: [3], description: "ابری", icon: "cloud" },
    { codes: [45, 48], description: "مه", icon: "fog" },
    { codes: [51, 53, 55, 56, 57], description: "نم نم باران", icon: "rain" },
    { codes: [61, 63, 65, 66, 67], description: "باران", icon: "rain" },
    { codes: [71, 73, 75, 77], description: "برف", icon: "snow" },
    { codes: [80, 81, 82], description: "رگبار باران", icon: "rain" },
    { codes: [85, 86], description: "رگبار برف", icon: "snow" },
    { codes: [95, 96, 99], description: "رعد و برق", icon: "thunder" },
];
const weatherNumber = new Intl.NumberFormat("fa-IR");
const temperatureNumber = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
// Store preferences and recent locations separately from forecast entries.
const temperaturePreferenceKey = "weather-app:temperature-unit";
const recentCitiesKey = "weather-app:recent-cities";
const recentCitiesLimit = 5;
// Translate recognized location types when search results need extra detail.
const locationTypes = new Map([
    ["PPLC", "پایتخت"],
    ["PPL", "مکان مسکونی"],
    ["PPLX", "بخش مسکونی"],
    ["PPLL", "آبادی کوچک"],
    ["PPLA", "مرکز استان"],
    ["PPLA2", "مرکز تقسیمات اداری سطح دوم"],
]);
const administrativeFields = ["admin2", "admin3", "admin4"];
const weekdayFormat = new Intl.DateTimeFormat("fa-IR", { weekday: "long", timeZone: "UTC" });
// Reuse references to the form, messages, and dashboard across request and render functions.
const citySearchForm = document.getElementById("city-search-form");
const citySearchInput = document.getElementById("city-search-input");
const searchButton = citySearchForm.querySelector('button[type="submit"]');
const cityResults = document.getElementById("city-results");
const cityResultList = document.getElementById("city-result-list");
const statusMessage = document.getElementById("status-message");
const errorMessage = document.getElementById("error-message");
const currentWeatherCard = document.getElementById("current-weather");
const forecastSection = document.getElementById("forecast");
const forecastList = document.getElementById("forecast-list");
const forecastCardTemplate = document.getElementById("forecast-card-template");
const cacheInfo = document.getElementById("cache-info");
const cacheMessage = document.getElementById("cache-message");
const staleDataMessage = document.getElementById("stale-data-message");
const temperatureControls = document.getElementById("temperature-controls");
const unitButtons = temperatureControls.querySelectorAll(".unit-button");
const recentCitiesSection = document.getElementById("recent-cities");
const recentCityList = document.getElementById("recent-city-list");
// Keep the active location and raw readings in memory; restore only the saved preferences and history.
let selectedCity = null;
let weatherData = null;
let temperatureUnit = readTemperatureUnit();
let recentCities = readRecentCities();

// Distinguish an unsuccessful HTTP response from invalid response data.
class ApiHttpError extends Error {}

// Keep only the city fields needed by the UI and later forecast requests.
function normalizeCity(result) {
    if (!result || typeof result.name !== "string" || !result.name.trim() ||
        !Number.isFinite(result.latitude) || Math.abs(result.latitude) > 90 ||
        !Number.isFinite(result.longitude) || Math.abs(result.longitude) > 180) {
        return null;
    }

    return {
        id: Number.isFinite(result.id) ? result.id : null,
        name: result.name.trim(),
        admin1: typeof result.admin1 === "string" ? result.admin1.trim() : "",
        admin2: typeof result.admin2 === "string" ? result.admin2.trim() : "",
        admin3: typeof result.admin3 === "string" ? result.admin3.trim() : "",
        admin4: typeof result.admin4 === "string" ? result.admin4.trim() : "",
        featureCode: typeof result.feature_code === "string" ? result.feature_code : "",
        elevation: Number.isFinite(result.elevation) ? result.elevation : null,
        country: typeof result.country === "string" ? result.country.trim() : "",
        latitude: result.latitude,
        longitude: result.longitude,
        timezone: typeof result.timezone === "string" ? result.timezone.trim() : "",
    };
}

// Restore up to five valid and distinct locations without querying Geocoding.
function readRecentCities() {
    try {
        const stored = JSON.parse(localStorage.getItem(recentCitiesKey));
        if (!Array.isArray(stored)) return [];

        const cities = [];
        const keys = new Set();
        for (const entry of stored) {
            const city = normalizeCity({ ...entry, feature_code: entry?.featureCode });
            if (!city) continue;
            const key = getWeatherCacheKey(city);
            if (keys.has(key)) continue;
            keys.add(key);
            cities.push(city);
            if (cities.length === recentCitiesLimit) break;
        }
        return cities;
    } catch {
        return [];
    }
}

// Keep same-name locations recognizable with their region or coordinates.
function getRecentCityLabel(city) {
    // Find other saved locations with the same displayed name before adding details.
    const sameName = recentCities.filter(other => other.name === city.name);
    if (sameName.length < 2) return city.name;
    const parts = [city.name, city.admin1, city.country].filter(Boolean);
    // Add coordinates when a matching name, province, and country still leave the location ambiguous.
    const sameRegion = sameName.filter(other => other.admin1 === city.admin1 && other.country === city.country);
    if (sameRegion.length > 1) parts.push(`${city.latitude}، ${city.longitude}`);
    return parts.join("، ");
}

// Render the saved locations as buttons that select an already resolved city.
function renderRecentCities() {
    const buttons = document.createDocumentFragment();
    const activeKey = weatherData && selectedCity ? getWeatherCacheKey(selectedCity) : null;
    for (const city of recentCities) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "choice-button";
        button.textContent = getRecentCityLabel(city);
        if (getWeatherCacheKey(city) === activeKey) button.setAttribute("aria-current", "true");
        // Reuse forecast selection directly with the stored coordinates.
        button.addEventListener("click", () => selectCity(city));
        item.append(button);
        buttons.append(item);
    }
    recentCityList.replaceChildren(buttons);
    recentCitiesSection.hidden = recentCities.length === 0;
}

// Move a successfully viewed location to the front and persist only the latest five.
function rememberRecentCity(city) {
    const key = getWeatherCacheKey(city);
    // Remove the previous entry for these coordinates before adding the city at the front.
    recentCities = [city, ...recentCities.filter(entry => getWeatherCacheKey(entry) !== key)]
        .slice(0, recentCitiesLimit);
    try {
        localStorage.setItem(recentCitiesKey, JSON.stringify(recentCities));
    } catch {
        // Keep the list available in memory if storage is unavailable.
    }
    renderRecentCities();
}

// Lock search and recent-city controls while a request is pending.
function setRequestState(loading, message = "") {
    searchButton.disabled = loading;
    for (const button of recentCityList.querySelectorAll("button")) {
        button.disabled = loading;
    }
    if (loading) {
        citySearchForm.setAttribute("aria-busy", "true");
    } else {
        citySearchForm.removeAttribute("aria-busy");
    }
    statusMessage.textContent = message;
}

// Request JSON from either endpoint and identify an unsuccessful HTTP response.
async function fetchApiJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(requestTimeout) });
    if (!response.ok) throw new ApiHttpError(`Open-Meteo request failed: ${response.status}`);
    return response.json();
}

// Use the browser's offline hint only when there was a connection failure.
function showRequestError(error, fallback) {
    if (error instanceof SyntaxError) {
        errorMessage.textContent = "اطلاعات دریافتی معتبر نیست. لطفاً دوباره تلاش کنید.";
    } else if (error instanceof TypeError && navigator.onLine === false) {
        errorMessage.textContent = "اتصال اینترنت خود را بررسی کنید و دوباره تلاش کنید.";
    } else {
        errorMessage.textContent = fallback;
    }
}

// Hide the previous dashboard and clear its recent-city selection marker.
function hideWeather() {
    weatherData = null;
    currentWeatherCard.hidden = true;
    forecastSection.hidden = true;
    temperatureControls.hidden = true;
    cacheInfo.hidden = true;
    cacheMessage.hidden = true;
    cacheMessage.textContent = "";
    staleDataMessage.hidden = true;
    recentCityList.querySelector('[aria-current="true"]')?.removeAttribute("aria-current");
}

// Use the original Geocoding coordinates, preserving their available precision.
function getWeatherCacheKey(city) {
    return `weather:${city.latitude}:${city.longitude}`;
}

// Read and validate a saved response without removing or modifying the stored entry.
function readWeatherCache(key) {
    try {
        const entry = JSON.parse(localStorage.getItem(key));
        if (!entry || !Number.isSafeInteger(entry.receivedAt) || entry.receivedAt < 0 ||
            !validateWeather(entry.data)) return null;
        return entry;
    } catch {
        return null;
    }
}

// Store only a validated live response and the time it was received.
function writeWeatherCache(key, data) {
    const entry = { data, receivedAt: Date.now() };
    try {
        localStorage.setItem(key, JSON.stringify(entry));
    } catch {
        // A storage failure must not prevent live weather from being displayed.
    }
}

// Show the cache source, the response age and an explicit warning for stale data.
function showCacheInfo(age, stale) {
    if (age === null) {
        cacheMessage.textContent = "داده جدید از سرویس دریافت شد";
    } else {
        const minutes = Math.floor(age / (60 * 1000));
        const received = minutes === 0 ? "کمتر از یک دقیقه پیش" : `${weatherNumber.format(minutes)} دقیقه پیش`;
        cacheMessage.textContent = `داده از حافظه موقت. دریافت شده: ${received}`;
    }
    cacheInfo.hidden = false;
    cacheMessage.hidden = false;
    staleDataMessage.hidden = !stale;
}

// Display the weather and record the location only after weather is shown successfully.
async function selectCity(city) {
    if (searchButton.disabled) return;
    const shouldRestoreFocus = cityResults.contains(document.activeElement);
    selectedCity = city;
    hideWeather();
    cityResults.hidden = true;
    cityResultList.replaceChildren();
    errorMessage.textContent = "";
    if (shouldRestoreFocus) citySearchInput.focus();

    try {
        const key = getWeatherCacheKey(city);
        const cached = readWeatherCache(key);
        const age = cached ? Date.now() - cached.receivedAt : Infinity;
        // Treat negative ages as invalid and use the cache only within the freshness window.
        const cacheHit = age >= 0 && age < weatherCacheDuration;
        let stale = false;
        let data;
        if (cacheHit) {
            data = cached.data;
        } else {
            setRequestState(true, "در حال دریافت اطلاعات هواشناسی...");
            try {
                data = await fetchWeather(city);
                writeWeatherCache(key, data);
            } catch (error) {
                // Permit stale data for service failures; invalid response data follows the normal error path.
                const serviceUnavailable = error instanceof ApiHttpError ||
                    error instanceof TypeError || error?.name === "TimeoutError";
                if (!serviceUnavailable || !cached || age < weatherCacheDuration) throw error;
                data = cached.data;
                stale = true;
            }
        }
        renderWeather(city, data);
        weatherData = data;
        showCacheInfo(cacheHit || stale ? age : null, stale);
        rememberRecentCity(city);
    } catch (error) {
        hideWeather();
        showRequestError(error, "خطا در دریافت اطلاعات هواشناسی. لطفاً دوباره تلاش کنید.");
    } finally {
        setRequestState(false);
    }
}

// Parse a city-local calendar date in UTC so its weekday cannot shift in the browser's timezone.
function parseForecastDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}

// Reject incomplete forecasts and out-of-range values before rendering or caching.
function validateWeather(data) {
    const { current, daily } = data ?? {};
    if (!current || !daily) return false;

    // Keep zero and negative readings valid; null and missing fields are incomplete.
    const hasCurrent = currentFields.every(field => Number.isFinite(current[field]));
    if (!hasCurrent || (current.is_day !== 0 && current.is_day !== 1)) return false;
    if (current.relative_humidity_2m < 0 || current.relative_humidity_2m > 100 ||
        current.wind_speed_10m < 0 || !Number.isInteger(current.weather_code) ||
        current.weather_code < 0) return false;

    // Match each date to the readings at the same index in the API's parallel daily arrays.
    if (!Array.isArray(daily.time) || daily.time.length !== forecastDays) return false;
    for (let index = 0; index < forecastDays; index += 1) {
        if (!parseForecastDate(daily.time[index])) return false;
        for (const field of dailyFields) {
            if (!Array.isArray(daily[field]) || daily[field].length !== forecastDays ||
                !Number.isFinite(daily[field][index])) return false;
        }
        const probability = daily.precipitation_probability_max[index];
        const code = daily.weather_code[index];
        if (probability < 0 || probability > 100 || !Number.isInteger(code) || code < 0 ||
            daily.temperature_2m_min[index] > daily.temperature_2m_max[index]) return false;
    }
    return true;
}

// Request the assignment's forecast fields and validate the response before use.
async function fetchWeather(city) {
    const params = new URLSearchParams({
        latitude: city.latitude,
        longitude: city.longitude,
        current: currentFields.join(","),
        daily: dailyFields.join(","),
        timezone: "auto",
        forecast_days: forecastDays,
    });
    const data = await fetchApiJson(`${forecastEndpoint}?${params}`);
    if (!validateWeather(data)) throw new SyntaxError("Invalid forecast response");
    return data;
}

// Resolve a WMO code using the assignment's shared mapping.
function getWeatherCondition(code) {
    // Find the group containing this code, including code zero.
    return weatherConditions.find(condition => condition.codes.includes(code)) ??
        { description: "نامشخص", icon: "unknown" };
}

// Restore a supported preference or use Celsius when storage is empty or unavailable.
function readTemperatureUnit() {
    try {
        return localStorage.getItem(temperaturePreferenceKey) === "fahrenheit" ? "fahrenheit" : "celsius";
    } catch {
        return "celsius";
    }
}

// Expose the active unit through the same state used for visual highlighting.
function updateUnitButtons() {
    for (const button of unitButtons) {
        button.setAttribute("aria-pressed", String(button.dataset.unit === temperatureUnit));
    }
}

// Change only the display unit, leaving the raw response and its cache entry intact.
function handleTemperatureUnit(event) {
    const unit = event.currentTarget.dataset.unit;
    if (unit === temperatureUnit) return;
    temperatureUnit = unit;
    updateUnitButtons();
    try {
        localStorage.setItem(temperaturePreferenceKey, unit);
    } catch {
        // The current page can still use the chosen unit when storage is unavailable.
    }
    if (weatherData) renderTemperatures(weatherData);
}

// Always format from the original Celsius value so switching cannot compound rounding.
function formatTemperature(value) {
    const displayValue = temperatureUnit === "fahrenheit" ? value * 9 / 5 + 32 : value;
    return temperatureNumber.format(displayValue);
}

// Update only temperature values, leaving the cards and cache notices in place.
function renderTemperatures(data) {
    const { current, daily } = data;
    const symbol = temperatureUnit === "fahrenheit" ? "F°" : "C°";
    document.getElementById("current-temperature-value").textContent = formatTemperature(current.temperature_2m);
    document.getElementById("current-temperature-unit").textContent = symbol;
    document.getElementById("apparent-temperature").textContent =
        `${formatTemperature(current.apparent_temperature)}\u00A0${symbol}`;

    // The rendered cards follow the same order as the raw daily readings.
    const dailyTemperatures = forecastList.querySelectorAll(".forecast-temperatures");
    for (const [index, element] of dailyTemperatures.entries()) {
        const high = formatTemperature(daily.temperature_2m_max[index]);
        const low = formatTemperature(daily.temperature_2m_min[index]);
        element.textContent = `${high}\u00A0${symbol} / ${low}\u00A0${symbol}`;
    }
}

// Populate the current card and the seven daily cards from the validated response.
function renderWeather(city, data) {
    const { current, daily } = data;
    const condition = getWeatherCondition(current.weather_code);
    // Use daylight from the selected location's forecast while the dashboard stays light.
    const isNight = current.is_day === 0;
    const cards = document.createDocumentFragment();

    for (let index = 0; index < forecastDays; index += 1) {
        const card = forecastCardTemplate.content.cloneNode(true);
        const dayCondition = getWeatherCondition(daily.weather_code[index]);
        const icon = card.querySelector(".weather-icon");
        card.querySelector(".forecast-day").textContent = index === 0 ? "امروز" :
            weekdayFormat.format(parseForecastDate(daily.time[index]));
        icon.dataset.weather = dayCondition.icon;
        icon.setAttribute("aria-label", dayCondition.description);
        card.querySelector(".forecast-rain-chance").textContent =
            `${weatherNumber.format(daily.precipitation_probability_max[index])}٪`;
        cards.append(card);
    }

    document.getElementById("current-city").textContent = city.name;
    document.getElementById("current-country").textContent = city.country;
    document.getElementById("relative-humidity").textContent = `${weatherNumber.format(current.relative_humidity_2m)}٪`;
    document.getElementById("wind-speed").textContent = `${weatherNumber.format(current.wind_speed_10m)}\u00A0km/h`;
    document.getElementById("weather-description").textContent = condition.description;
    document.getElementById("weather-icon").dataset.weather = isNight && condition.icon === "sun" ? "moon" : condition.icon;
    currentWeatherCard.classList.toggle("is-night", isNight);
    // Insert the daily cards before populating their temperature values for the active unit.
    forecastList.replaceChildren(cards);
    renderTemperatures(data);
    currentWeatherCard.hidden = false;
    forecastSection.hidden = false;
    temperatureControls.hidden = false;
}

// Group only locations whose primary city, province and country labels match.
function getCityDetails(cities) {
    const groups = new Map();
    const details = new Map();
    for (const city of cities) {
        const key = JSON.stringify([city.name, city.admin1, city.country]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(city);
    }

    for (const group of groups.values()) {
        if (group.length < 2) continue;

        // Use administrative levels only when the group contains different labels.
        const usefulFields = administrativeFields.filter(field =>
            // Count unique labels per level so shared labels do not add noise.
            new Set(group.map(city => city[field])).size > 1);
        const byLabel = new Map();
        for (const city of group) {
            // Collect distinct, nonempty region names without repeating the primary labels.
            const region = [...new Set(usefulFields.map(field => city[field]))]
                .filter(name => name && name !== city.name && name !== city.admin1 && name !== city.country)
                .join("، ");
            const type = locationTypes.get(city.featureCode) ?? "";
            const elevation = city.elevation === null ? "" : `ارتفاع: ${weatherNumber.format(city.elevation)} متر`;
            details.set(city, { region, type, elevation, coordinates: "" });
            const key = JSON.stringify([region, type, elevation]);
            if (!byLabel.has(key)) byLabel.set(key, []);
            byLabel.get(key).push(city);
        }

        for (const matches of byLabel.values()) {
            if (matches.length < 2) continue;
            // Try three decimal places first for shorter coordinate labels.
            const rounded = matches.map(city => `${city.latitude.toFixed(3)}, ${city.longitude.toFixed(3)}`);
            // Increase precision for a rounded pair only when it would still look identical.
            for (const [index, city] of matches.entries()) {
                details.get(city).coordinates = rounded.indexOf(rounded[index]) === rounded.lastIndexOf(rounded[index])
                    ? rounded[index]
                    : `${city.latitude}, ${city.longitude}`;
            }
        }
    }
    return details;
}

// Add optional disambiguation without changing the existing city button or its action.
function appendCityDetails(button, label, name, details) {
    if (details.type) {
        const title = document.createElement("span");
        const type = document.createElement("span");
        title.className = "city-result-title";
        type.className = "city-result-type";
        type.textContent = details.type;
        name.replaceWith(title);
        title.append(name, type);
    }
    if (details.region) {
        const region = document.createElement("span");
        region.className = "city-result-region";
        region.textContent = details.region;
        label.append(region);
    }
    if (details.coordinates) {
        const coordinates = document.createElement("bdi");
        coordinates.className = "city-result-region";
        coordinates.dir = "ltr";
        coordinates.textContent = details.coordinates;
        label.append(coordinates);
    }
    if (details.elevation) {
        const elevation = document.createElement("span");
        const icon = document.createElement("span");
        const text = document.createElement("span");
        elevation.className = "city-result-elevation";
        icon.className = "city-result-mountain";
        icon.setAttribute("aria-hidden", "true");
        text.textContent = details.elevation;
        elevation.append(icon, text);
        button.classList.add("city-result-with-elevation");
        button.append(elevation);
    }
}

// Render each API result as a native button using text nodes for external values.
function renderCityResults(cities) {
    const cityDetails = getCityDetails(cities);
    for (const city of cities) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        const icon = document.createElement("span");
        const label = document.createElement("span");
        const name = document.createElement("bdi");
        const region = document.createElement("span");

        button.type = "button";
        button.className = "choice-button city-result-button";
        icon.className = "ui-icon icon-location";
        icon.setAttribute("aria-hidden", "true");
        label.className = "city-result-label";
        name.className = "city-result-name";
        name.textContent = city.name;
        region.className = "city-result-region";
        region.textContent = [city.admin1, city.country].filter(Boolean).join("، ");
        label.append(name, region);
        button.append(icon, label);
        const details = cityDetails.get(city);
        if (details) appendCityDetails(button, label, name, details);

        // Use the same selection handler for automatic and manual selection.
        button.addEventListener("click", () => selectCity(city));
        item.append(button);
        cityResultList.append(item);
    }
    cityResults.hidden = false;
    statusMessage.textContent = "شهر مورد نظر را از فهرست انتخاب کنید.";
}

// Accept populated places while excluding historical, abandoned and destroyed places.
function isPopulatedPlace(featureCode) {
    return typeof featureCode === "string" && featureCode.startsWith("PPL") &&
        !["PPLH", "PPLQ", "PPLW"].includes(featureCode);
}

// Validate the Geocoding response before filtering matches or handling an empty search.
async function fetchCities(name) {
    const params = new URLSearchParams({ name, count: "5", language: "fa" });
    const data = await fetchApiJson(`${citySearchEndpoint}?${params}`);
    if (!data || typeof data !== "object" || Array.isArray(data) || data.error === true) {
        throw new SyntaxError("Invalid geocoding response");
    }
    const { results } = data;
    // A successful Geocoding response may omit its results array when there are no matches.
    if (results === undefined || (Array.isArray(results) && results.length === 0)) {
        return { cities: [], message: "شهری با این نام پیدا نشد" };
    }
    // Reject malformed result entries before interpreting their feature codes.
    if (!Array.isArray(results) || results.some(result => typeof result?.feature_code !== "string")) {
        throw new SyntaxError("Invalid geocoding results");
    }

    // Keep valid results in API order without requesting additional matches.
    const cities = results.slice(0, 5)
        .filter(result => isPopulatedPlace(result?.feature_code))
        .map(normalizeCity);
    if (cities.includes(null)) throw new SyntaxError("Invalid geocoding location");
    if (cities.length > 0) return { cities, message: "" };

    // GeoNames uses the PCL family for countries and other political entities.
    const onlyCountries = results.every(result =>
        typeof result?.feature_code === "string" && result.feature_code.startsWith("PCL"));
    const message = onlyCountries
        ? "لطفاً نام یک شهر را وارد کنید، نه نام کشور."
        : "شهری با این نام پیدا نشد. لطفاً نام یک شهر را وارد کنید.";
    return { cities, message };
}

// Validate and lock the form, then act on the filtered matches or report a failure.
async function handleCitySearch(event) {
    event.preventDefault();
    if (searchButton.disabled) return;

    cityResults.hidden = true;
    cityResultList.replaceChildren();
    statusMessage.textContent = "";
    errorMessage.textContent = "";
    citySearchInput.removeAttribute("aria-invalid");

    const name = citySearchInput.value.trim();
    if (!name) {
        citySearchInput.setAttribute("aria-invalid", "true");
        errorMessage.textContent = "لطفاً نام شهر را وارد کنید.";
        return;
    }

    selectedCity = null;
    hideWeather();
    setRequestState(true, "در حال جستجوی شهر...");

    let result;
    try {
        result = await fetchCities(name);
    } catch (error) {
        showRequestError(error, "خطا در دریافت اطلاعات شهرها. لطفاً دوباره تلاش کنید.");
        return;
    } finally {
        setRequestState(false);
    }

    const { cities, message } = result;
    if (cities.length === 0) {
        statusMessage.textContent = message;
    } else if (cities.length === 1) {
        await selectCity(cities[0]);
    } else {
        renderCityResults(cities);
    }
}

// Connect the existing controls and render saved state without requesting weather on startup.
citySearchForm.addEventListener("submit", handleCitySearch);
for (const button of unitButtons) {
    button.addEventListener("click", handleTemperatureUnit);
}
updateUnitButtons();
renderRecentCities();
