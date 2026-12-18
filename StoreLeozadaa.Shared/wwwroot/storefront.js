const neonColors = ["#9a39f2", "#db43ed", "#b465ff", "#ff4fd8"];
let trailColorIndex = 0;
const audioTracks = [
    "_content/StoreLeozadaa.Shared/audio/soundtrack.mp3",
    "_content/StoreLeozadaa.Shared/audio/soundtrack2.mp3",
    "_content/StoreLeozadaa.Shared/audio/soundtrack3.mp3",
    "_content/StoreLeozadaa.Shared/audio/soundtrack4.mp3",
    "_content/StoreLeozadaa.Shared/audio/soundtrack5.mp3",
    "_content/StoreLeozadaa.Shared/audio/soundtrack6.mp3"
];
const pendingAutoplayRetries = new WeakSet();
let audioContext;
let audioAnalyser;
let audioGain;
let audioData;
let currentVolume = 0.55;
let bassAnimationFrame = 0;
let bassPulse = 0;
let lastBassHit = 0;
let analyzedAudio;
let backgroundEffect;
let backgroundEffectFrame = 0;
let lastBackgroundFrame = 0;
let lastParticleBurst = 0;
let bassHitTimer = 0;

export async function getExchangeRates() {
    const cacheKey = "leozadaa-exchange-rates-ars-v2";
    const cacheDuration = 24 * 60 * 60 * 1000;
    let cached = null;

    try {
        cached = JSON.parse(window.localStorage.getItem(cacheKey) || "null");
    } catch {
        cached = null;
    }

    if (cached?.rates && Date.now() - cached.fetchedAt < cacheDuration) {
        return { ...cached, isStale: false };
    }

    const rateSources = [
        "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/ars.min.json",
        "https://latest.currency-api.pages.dev/v1/currencies/ars.min.json"
    ];

    for (const source of rateSources) {
        try {
            const response = await fetch(source, { signal: AbortSignal.timeout(8000) });
            if (!response.ok) continue;
            const data = await response.json();
            const arsRates = data.ars;
            if (!arsRates || typeof arsRates.usd !== "number" || typeof arsRates.brl !== "number") continue;

            const snapshot = {
                rates: Object.fromEntries(Object.entries(arsRates).map(([code, rate]) => [code.toUpperCase(), rate])),
                fetchedAt: Date.now()
            };
            try {
                window.localStorage.setItem(cacheKey, JSON.stringify(snapshot));
            } catch {
                // Keep the live rates for this session when browser storage is unavailable.
            }
            return snapshot;
        } catch {
            // Try the backup CDN before falling back to the last saved rates.
        }
    }

    return cached?.rates ? cached : null;
}

export function initialize(loader, language) {
    setDocumentLanguage(language);

    if (loader) {
        window.setTimeout(() => loader.classList.add("is-hidden"), 1050);
    }

    initializeStarfield();
    initializeVisitorMetrics();

    if (window.matchMedia("(pointer: coarse), (prefers-reduced-motion: reduce)").matches) {
        return;
    }

    if (document.querySelector(".neon-cursor")) {
        return;
    }

    const cursor = document.createElement("div");
    cursor.className = "neon-cursor";
    cursor.setAttribute("aria-hidden", "true");
    document.body.append(cursor);

    let lastX = null;
    let lastY = null;
    let animationFrame = 0;
    let pendingX = 0;
    let pendingY = 0;
    const serviceVisuals = [...document.querySelectorAll(".product-visual")];

    document.addEventListener("pointermove", event => {
        pendingX = event.clientX;
        pendingY = event.clientY;
        if (animationFrame) return;
        animationFrame = window.requestAnimationFrame(() => {
            cursor.style.setProperty("--cursor-x", `${pendingX}px`);
            cursor.style.setProperty("--cursor-y", `${pendingY}px`);
            cursor.classList.add("is-visible");
            updateServicePointerResponse(serviceVisuals, pendingX, pendingY);
            animationFrame = 0;

            if (lastX !== null) {
                const distance = Math.hypot(pendingX - lastX, pendingY - lastY);
                if (distance > 12) {
                    const color = createTrailLine(lastX, lastY, pendingX, pendingY, distance);
                    cursor.style.setProperty("--cursor-color", color);
                    lastX = pendingX;
                    lastY = pendingY;
                }
            } else {
                lastX = pendingX;
                lastY = pendingY;
            }
        });
    }, { passive: true });

    document.addEventListener("pointerleave", () => {
        cursor.classList.remove("is-visible");
        lastX = null;
        lastY = null;
        serviceVisuals.forEach(visual => visual.style.setProperty("--pointer-energy", "0"));
    });
}

function initializeVisitorMetrics() {
    const panel = document.getElementById("visitor-metrics");
    const endpoint = window.leozadaaMetricsEndpoint;
    if (!panel || !endpoint) {
        return;
    }

    let apiBase;
    try {
        apiBase = new URL(endpoint);
        if (apiBase.protocol !== "https:") {
            throw new Error("The visitor metrics endpoint must use HTTPS.");
        }
    } catch (error) {
        console.error("Visitor metrics endpoint is invalid.", error);
        return;
    }

    let sessionId;
    try {
        sessionId = window.localStorage.getItem("leozadaa-metrics-session");
        if (!sessionId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) {
            sessionId = crypto.randomUUID();
            window.localStorage.setItem("leozadaa-metrics-session", sessionId);
        }
    } catch (error) {
        console.warn("Visitor session storage is unavailable; active tabs may be counted separately.", error);
        sessionId = crypto.randomUUID();
    }

    const totalElement = document.getElementById("visitor-total");
    const onlineElement = document.getElementById("visitor-online");
    if (!totalElement || !onlineElement) {
        console.error("Visitor metrics display elements are missing.");
        return;
    }

    let visitRegistered = false;
    const sendHeartbeat = async () => {
        if (document.hidden) {
            return;
        }

        try {
            const response = await fetch(new URL(`/api/${visitRegistered ? "heartbeat" : "visit"}`, apiBase), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ sessionId })
            });
            if (!response.ok) {
                throw new Error(`Visitor metrics request failed with status ${response.status}.`);
            }

            const data = await response.json();
            if (!Number.isSafeInteger(data.totalVisits) || !Number.isSafeInteger(data.onlineNow)) {
                throw new Error("Visitor metrics response has an invalid shape.");
            }

            updateMetricValue(totalElement, data.totalVisits);
            updateMetricValue(onlineElement, data.onlineNow);
            visitRegistered = true;
        } catch (error) {
            totalElement.textContent = "—";
            onlineElement.textContent = "—";
            console.error("Could not update visitor metrics.", error);
        }
    };

    sendHeartbeat();
    window.setInterval(() => sendHeartbeat(), 25000);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) {
            sendHeartbeat();
        }
    });
}

function updateMetricValue(element, value) {
    const formattedValue = new Intl.NumberFormat().format(value);
    if (element.textContent === formattedValue) {
        return;
    }

    element.textContent = formattedValue;
    element.classList.remove("visitor-metric-value-updated");
    void element.offsetWidth;
    element.classList.add("visitor-metric-value-updated");
}

function updateServicePointerResponse(visuals, pointerX, pointerY) {
    for (const visual of visuals) {
        const bounds = visual.getBoundingClientRect();
        const centerX = bounds.left + bounds.width / 2;
        const centerY = bounds.top + bounds.height / 2;
        const deltaX = pointerX - centerX;
        const deltaY = pointerY - centerY;
        const distance = Math.hypot(deltaX, deltaY);
        const response = Math.max(0, 1 - distance / 280);
        visual.style.setProperty("--pointer-energy", response.toFixed(3));

        const angle = Math.atan2(deltaY, deltaX) + Math.PI / 2;
        const progress = ((angle + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2);
        visual.style.setProperty("--pointer-orbit-progress", `${(progress * 100).toFixed(2)}%`);
    }
}

export function setDocumentLanguage(language) {
    document.documentElement.lang = language === "pt" ? "pt-BR" : language;
}

export function selectRandomTrack(audio) {
    const trackIndex = Math.floor(Math.random() * audioTracks.length);
    audio.src = audioTracks[trackIndex];
    audio.load();
    return trackIndex;
}

export async function initializeAudio(audio, volume) {
    currentVolume = Math.min(1, Math.max(0, Number(volume)));
    audio.volume = currentVolume;
    try {
        await audio.play();
        await enableAudioAnalysis(audio);
        return true;
    } catch (error) {
        if (error.name === "NotAllowedError") {
            retryAutoplayAfterInteraction(audio);
            return false;
        }
        throw error;
    }
}

function retryAutoplayAfterInteraction(audio) {
    if (pendingAutoplayRetries.has(audio)) {
        return;
    }

    pendingAutoplayRetries.add(audio);
    const retry = event => {
        if (!event.isTrusted || event.target instanceof Element && event.target.closest(".soundtrack-player")) {
            return;
        }

        document.removeEventListener("pointerdown", retry, true);
        document.removeEventListener("keydown", retry, true);
        pendingAutoplayRetries.delete(audio);
        initializeAudio(audio, currentVolume).catch(error => {
            console.error("Could not start soundtrack after user interaction.", error);
        });
    };

    document.addEventListener("pointerdown", retry, true);
    document.addEventListener("keydown", retry, true);
}

export async function togglePlayback(audio) {
    if (!audio.paused) {
        audio.pause();
        return false;
    }

    try {
        await audio.play();
        await enableAudioAnalysis(audio);
        return true;
    } catch (error) {
        if (error.name === "NotAllowedError") {
            return false;
        }
        throw error;
    }
}

export async function setAudioTrack(audio, trackIndex, wasPlaying) {
    audio.src = audioTracks[trackIndex];
    audio.load();

    if (!wasPlaying) {
        return false;
    }

    try {
        await audio.play();
        await enableAudioAnalysis(audio);
        return true;
    } catch (error) {
        if (error.name === "NotAllowedError") {
            return false;
        }
        throw error;
    }
}

export function toggleMute(audio) {
    audio.muted = !audio.muted;
    if (audioGain) {
        audioGain.gain.setTargetAtTime(
            audio.muted ? 0 : currentVolume,
            audioContext.currentTime,
            0.04
        );
    }
    if (audio.muted) {
        stopBassVisualization();
    } else {
        startBassVisualization();
    }
    return audio.muted;
}

export function setVolume(audio, volume) {
    currentVolume = Math.min(1, Math.max(0, Number(volume)));
    if (audioGain) {
        audioGain.gain.setTargetAtTime(
            audio.muted ? 0 : currentVolume,
            audioContext.currentTime,
            0.04
        );
    } else {
        audio.volume = currentVolume;
    }
    if (currentVolume === 0) {
        stopBassVisualization();
    } else if (!audio.muted) {
        startBassVisualization();
    }
}

async function enableAudioAnalysis(audio) {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return;
    }

    const AudioContextType = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextType) {
        return;
    }

    if (!audioContext) {
        audioContext = new AudioContextType();
    }

    if (audioContext.state !== "running") {
        try {
            await audioContext.resume();
        } catch (error) {
            if (error.name === "NotAllowedError" || error.name === "InvalidStateError") {
                return;
            }
            throw error;
        }
    }

    if (audioContext.state !== "running") {
        return;
    }

    if (!audioAnalyser) {
        const source = audioContext.createMediaElementSource(audio);
        audioAnalyser = audioContext.createAnalyser();
        audioGain = audioContext.createGain();
        audioAnalyser.fftSize = 1024;
        audioAnalyser.smoothingTimeConstant = 0.78;
        audioData = new Uint8Array(audioAnalyser.frequencyBinCount);
        source.connect(audioAnalyser);
        audioAnalyser.connect(audioGain);
        audioGain.connect(audioContext.destination);
        audio.volume = 1;
        analyzedAudio = audio;
        audio.addEventListener("pause", stopBassVisualization);
        audio.addEventListener("ended", stopBassVisualization);
    }

    audioGain.gain.setTargetAtTime(
        audio.muted ? 0 : currentVolume,
        audioContext.currentTime,
        0.04
    );
    startBassVisualization();
}

function startBassVisualization() {
    if (!audioAnalyser || bassAnimationFrame || !audioData ||
        !analyzedAudio || analyzedAudio.paused || analyzedAudio.muted || currentVolume === 0) {
        return;
    }

    let smoothedLevel = 0;
    const update = () => {
        bassAnimationFrame = 0;
        if (!audioAnalyser || !audioData || audioContext?.state !== "running" ||
            !analyzedAudio || analyzedAudio.paused || analyzedAudio.muted || currentVolume === 0) {
            stopBassVisualization();
            return;
        }

        try {
            audioAnalyser.getByteFrequencyData(audioData);
            const bassBins = Math.min(6, audioData.length);
            let total = 0;
            for (let i = 1; i < bassBins; i++) {
                total += audioData[i];
            }

            const energy = total / Math.max(1, bassBins - 1) / 255;
            smoothedLevel += (energy - smoothedLevel) * 0.28;
            const now = performance.now();
            if (energy > Math.max(0.16, smoothedLevel * 1.42) && now - lastBassHit > 170) {
                bassPulse = Math.min(1.5, bassPulse + 0.95 + energy * 0.5);
                lastBassHit = now;
                triggerBassHit();
                emitBassParticles(energy);
            }

            bassPulse *= 0.84;
            const level = Math.min(1, Math.max(energy * 0.65, bassPulse));
            updateBassGlow(level);
        } catch (error) {
            console.error("Audio-reactive visuals could not read the current audio frame.", error);
            stopBassVisualization();
            return;
        }

        bassAnimationFrame = window.requestAnimationFrame(update);
    };

    bassAnimationFrame = window.requestAnimationFrame(update);
}

function stopBassVisualization() {
    if (bassAnimationFrame) {
        window.cancelAnimationFrame(bassAnimationFrame);
        bassAnimationFrame = 0;
    }
    bassPulse = 0;
    updateBassGlow(0);
}

function updateBassGlow(level) {
    const collection = document.querySelector(".collection");
    const storefront = document.querySelector(".storefront");
    if (!collection || !storefront) {
        return;
    }

    const audioPlaying = isAudioCurrentlyPlaying();
    const bassLevel = audioPlaying ? Math.max(level, 0.12) : 0;
    collection.style.setProperty("--bass-level", bassLevel.toFixed(3));
    storefront.style.setProperty("--bass-level", bassLevel.toFixed(3));
    storefront.style.setProperty("--orbit-speed", `${(3.2 - bassLevel * 2.3).toFixed(2)}s`);
    storefront.style.setProperty("--glow-pulse-speed", `${(2.2 - bassLevel * 1.6).toFixed(2)}s`);
    collection.classList.toggle("audio-playing", audioPlaying);
    storefront.classList.toggle("audio-playing", audioPlaying);
}

function isAudioCurrentlyPlaying() {
    const audio = analyzedAudio || document.querySelector(".soundtrack-player audio");
    return Boolean(audio && !audio.paused && !audio.muted && currentVolume > 0);
}

function triggerBassHit() {
    const collection = document.querySelector(".collection");
    if (!collection) {
        return;
    }

    collection.classList.remove("bass-hit");
    void collection.offsetWidth;
    collection.classList.add("bass-hit");
    window.clearTimeout(bassHitTimer);
    bassHitTimer = window.setTimeout(() => collection.classList.remove("bass-hit"), 190);
}

function initializeStarfield() {
    if (backgroundEffect) {
        return;
    }

    const storefront = document.querySelector(".storefront");
    if (!storefront) {
        return;
    }

    const canvas = document.createElement("canvas");
    canvas.className = "starfield-canvas";
    canvas.setAttribute("aria-hidden", "true");
    storefront.prepend(canvas);

    const context = canvas.getContext("2d");
    if (!context) {
        canvas.remove();
        return;
    }

    backgroundEffect = {
        canvas,
        context,
        width: 0,
        height: 0,
        centerX: 0,
        centerY: 0,
        particles: [],
        reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches
    };

    resizeBackgroundCanvas();
    backgroundEffect.particles = Array.from({ length: 54 }, () => createStar());
    window.addEventListener("resize", refreshStarfield, { passive: true });
    window.addEventListener("pageshow", refreshStarfield, { passive: true });
    document.addEventListener("visibilitychange", handleStarfieldVisibilityChange);

    const audio = document.querySelector(".soundtrack-player audio");
    if (audio) {
        audio.addEventListener("play", handleAudioVisualStateChange);
        audio.addEventListener("pause", handleAudioVisualStateChange);
        audio.addEventListener("ended", handleAudioVisualStateChange);
        audio.addEventListener("volumechange", handleAudioVisualStateChange);
    }

    if (!backgroundEffect.reducedMotion) {
        animateStarfield();
    } else {
        drawStarfield(0, isAudioCurrentlyPlaying());
    }
}

function refreshStarfield() {
    if (!backgroundEffect) {
        return;
    }

    resizeBackgroundCanvas();
    lastBackgroundFrame = 0;
    const level = Number.parseFloat(
        document.querySelector(".collection")?.style.getPropertyValue("--bass-level") || "0"
    );
    drawStarfield(level, isAudioCurrentlyPlaying());
    animateStarfield();
}

function handleStarfieldVisibilityChange() {
    if (document.visibilityState !== "visible") {
        return;
    }

    refreshStarfield();
    if (audioContext && isAudioCurrentlyPlaying() && audioContext.state !== "running") {
        audioContext.resume().then(startBassVisualization).catch(error => {
            console.error("Could not resume audio analysis after returning to the page.", error);
        });
    }
}

function handleAudioVisualStateChange() {
    updateBassGlow(0);
    refreshStarfield();
    if (isAudioCurrentlyPlaying()) {
        startBassVisualization();
    }
}

function resizeBackgroundCanvas() {
    if (!backgroundEffect) {
        return;
    }

    const { canvas, context } = backgroundEffect;
    const scale = Math.min(window.devicePixelRatio || 1, 1);
    backgroundEffect.width = window.innerWidth;
    backgroundEffect.height = window.innerHeight;
    backgroundEffect.centerX = window.innerWidth / 2;
    backgroundEffect.centerY = window.innerHeight / 2;
    canvas.width = Math.round(window.innerWidth * scale);
    canvas.height = Math.round(window.innerHeight * scale);
    context.setTransform(scale, 0, 0, scale, 0, 0);
}

function createStar(burst = false) {
    const { width, height, centerX, centerY } = backgroundEffect;
    const angle = Math.random() * Math.PI * 2;
    const speed = burst ? 2 + Math.random() * 5 : 0.15 + Math.random() * 0.8;

    return {
        x: burst ? centerX : Math.random() * width,
        y: burst ? centerY : Math.random() * height,
        vx: Math.cos(angle),
        vy: Math.sin(angle),
        speed,
        radius: 0.5 + Math.random() * 1.2,
        alpha: 0.45 + Math.random() * 0.55,
        burst
    };
}

function emitBassParticles(energy) {
    const now = performance.now();
    if (now - lastParticleBurst < 220) {
        return;
    }

    lastParticleBurst = now;
    if (!backgroundEffect) {
        return;
    }

    const count = 5 + Math.round(energy * 8);
    for (let i = 0; i < count; i++) {
        backgroundEffect.particles.push(createStar(true));
    }
    if (backgroundEffect.particles.length > 88) {
        backgroundEffect.particles.splice(0, backgroundEffect.particles.length - 88);
    }
}

function animateStarfield() {
    if (!backgroundEffect || backgroundEffect.reducedMotion ||
        document.visibilityState !== "visible" || backgroundEffectFrame) {
        return;
    }

    backgroundEffectFrame = window.requestAnimationFrame(drawStarfieldFrame);
}

function drawStarfieldFrame(timestamp) {
    backgroundEffectFrame = 0;
    if (!backgroundEffect || backgroundEffect.reducedMotion ||
        document.visibilityState !== "visible") {
        return;
    }

    try {
        if (timestamp - lastBackgroundFrame >= 1000 / 30) {
            const level = Number.parseFloat(
                document.querySelector(".collection")?.style.getPropertyValue("--bass-level") || "0"
            );
            drawStarfield(level, isAudioCurrentlyPlaying());
            lastBackgroundFrame = timestamp;
        }
    } catch (error) {
        console.error("The background starfield frame could not be drawn.", error);
    } finally {
        animateStarfield();
    }
}

function drawStarfield(level, audioPlaying) {
    if (!backgroundEffect) {
        return;
    }

    const { context, width, height, particles } = backgroundEffect;
    context.clearRect(0, 0, width, height);

    const targetCount = audioPlaying ? 66 : 54;
    for (let i = particles.length; i < targetCount; i++) {
        particles.push(createStar());
    }

    for (let i = particles.length - 1; i >= 0; i--) {
        const particle = particles[i];
        particle.speed = audioPlaying
            ? Math.min(18, particle.speed + 0.04 + level * 0.18)
            : Math.max(0.08, particle.speed * 0.94);
        particle.x += particle.vx * particle.speed;
        particle.y += particle.vy * particle.speed;

        if (particle.x < -10 || particle.x > width + 10 ||
            particle.y < -10 || particle.y > height + 10) {
            if (particle.burst) {
                particles.splice(i, 1);
                continue;
            }
            particles[i] = createStar();
            continue;
        }

        const tail = audioPlaying
            ? Math.min(48, particle.speed * (2 + level * 5))
            : Math.min(12, particle.speed * 1.5);
        const tailX = particle.x - particle.vx * tail;
        const tailY = particle.y - particle.vy * tail;
        context.beginPath();
        context.moveTo(tailX, tailY);
        context.lineTo(particle.x, particle.y);
        const trailOpacity = audioPlaying ? 0.7 + level * 0.3 : 0.1;
        context.strokeStyle = `rgba(224, 185, 255, ${particle.alpha * trailOpacity})`;
        context.lineWidth = particle.radius * (audioPlaying ? 0.9 + level * 1.8 : 0.65);
        context.stroke();

        context.beginPath();
        const starOpacity = particle.alpha * (audioPlaying ? 0.8 + level * 0.2 : 0.12);
        context.fillStyle = `rgba(255, 255, 255, ${starOpacity})`;
        context.arc(particle.x, particle.y, particle.radius * (audioPlaying ? 0.8 + level : 0.7), 0, Math.PI * 2);
        context.fill();
    }
}

function createTrailLine(fromX, fromY, toX, toY, length) {
    const line = document.createElement("span");
    const color = neonColors[trailColorIndex % neonColors.length];
    trailColorIndex++;
    line.className = "neon-trail-line";
    line.setAttribute("aria-hidden", "true");
    line.style.left = `${fromX}px`;
    line.style.top = `${fromY}px`;
    line.style.width = `${length}px`;
    line.style.setProperty("--line-angle", `${Math.atan2(toY - fromY, toX - fromX)}rad`);
    line.style.setProperty("--line-color", color);
    document.body.append(line);
    window.setTimeout(() => line.remove(), 420);
    return color;
}
