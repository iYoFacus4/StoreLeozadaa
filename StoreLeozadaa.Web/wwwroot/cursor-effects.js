(() => {
    if (window.matchMedia("(pointer: coarse), (prefers-reduced-motion: reduce)").matches) {
        return;
    }

    const colors = ["#9a39f2", "#db43ed", "#b465ff", "#ff4fd8"];
    const maxTrails = 32;
    let previousX = null;
    let previousY = null;
    let lastTrailTime = 0;
    let colorIndex = 0;
    const trails = [];

    document.addEventListener("pointermove", event => {
        if (event.pointerType === "touch") {
            return;
        }

        if (previousX === null) {
            previousX = event.clientX;
            previousY = event.clientY;
            return;
        }

        const dx = event.clientX - previousX;
        const dy = event.clientY - previousY;
        const distance = Math.hypot(dx, dy);
        const now = performance.now();
        if (distance < 10 || now - lastTrailTime < 16) {
            return;
        }

        const angle = Math.atan2(dy, dx);
        const length = Math.min(distance, 120);
        const startX = distance > length ? event.clientX - Math.cos(angle) * length : previousX;
        const startY = distance > length ? event.clientY - Math.sin(angle) * length : previousY;
        const collection = document.querySelector(".collection");
        const bass = Number.parseFloat(
            collection ? getComputedStyle(collection).getPropertyValue("--bass-level") : "0"
        ) || 0;
        const energy = Math.min(1, Math.max(0, bass));
        const trail = document.createElement("span");

        trail.className = "cursor-led-trail";
        trail.setAttribute("aria-hidden", "true");
        trail.style.left = `${startX}px`;
        trail.style.top = `${startY}px`;
        trail.style.setProperty("--trail-length", `${length}px`);
        trail.style.setProperty("--trail-angle", `${angle}rad`);
        trail.style.setProperty("--trail-color", colors[colorIndex++ % colors.length]);
        trail.style.setProperty("--trail-energy", energy.toFixed(2));
        trail.style.setProperty("--trail-speed", `${Math.max(120, 260 - energy * 120)}ms`);
        document.body.append(trail);
        trails.push(trail);
        if (trails.length > maxTrails) {
            trails.shift().remove();
        }

        trail.addEventListener("animationend", () => {
            const index = trails.indexOf(trail);
            if (index !== -1) {
                trails.splice(index, 1);
            }
            trail.remove();
        }, { once: true });

        previousX = event.clientX;
        previousY = event.clientY;
        lastTrailTime = now;
    }, { passive: true });

    document.addEventListener("pointerleave", () => {
        previousX = null;
        previousY = null;
    });
})();
