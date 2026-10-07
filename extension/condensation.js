(() => {
  const host = document.querySelector(".condensation-background");
  const canvas = host?.querySelector("canvas");
  if (!host || !canvas) return;

  const context = canvas.getContext("2d");
  if (!context) return;

  const blobs = [
    { x: 0.16, y: 0.18, radius: 0.34, speed: 0.00034, phase: 0.4, color: [37, 99, 235] },
    { x: 0.84, y: 0.26, radius: 0.28, speed: 0.00028, phase: 2.3, color: [99, 102, 241] },
    { x: 0.6, y: 0.88, radius: 0.4, speed: 0.00022, phase: 4.2, color: [14, 165, 233] }
  ];
  let width = 0;
  let height = 0;
  let frame = 0;
  let visible = true;
  let dark = document.documentElement.dataset.theme === "dark";

  const resize = () => {
    const bounds = host.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, bounds.width);
    height = Math.max(1, bounds.height);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
  };

  const render = (now) => {
    context.clearRect(0, 0, width, height);
    if (!dark) return;

    context.globalCompositeOperation = "screen";
    for (const blob of blobs) {
      const drift = now * blob.speed + blob.phase;
      const x = (blob.x + Math.sin(drift) * 0.055) * width;
      const y = (blob.y + Math.cos(drift * 0.8) * 0.06) * height;
      const radius = Math.max(width, height) * blob.radius;
      const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, `rgba(${blob.color.join(",")}, 0.16)`);
      gradient.addColorStop(0.45, `rgba(${blob.color.join(",")}, 0.06)`);
      gradient.addColorStop(1, `rgba(${blob.color.join(",")}, 0)`);
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
    }
    context.globalCompositeOperation = "source-over";
  };

  const tick = (now) => {
    render(now);
    frame = dark && visible && !document.hidden ? requestAnimationFrame(tick) : 0;
  };

  const restart = () => {
    if (!frame && dark && visible && !document.hidden) frame = requestAnimationFrame(tick);
  };

  const themeObserver = new MutationObserver(() => {
    dark = document.documentElement.dataset.theme === "dark";
    if (!dark) {
      context.clearRect(0, 0, width, height);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    } else {
      restart();
    }
  });

  const resizeObserver = new ResizeObserver(resize);
  const visibilityObserver = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? true;
    if (!visible && frame) cancelAnimationFrame(frame), frame = 0;
    restart();
  });

  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  resizeObserver.observe(host);
  visibilityObserver.observe(host);
  document.addEventListener("visibilitychange", restart);
  resize();
  restart();

  window.addEventListener("pagehide", () => {
    if (frame) cancelAnimationFrame(frame);
    themeObserver.disconnect();
    resizeObserver.disconnect();
    visibilityObserver.disconnect();
    document.removeEventListener("visibilitychange", restart);
  }, { once: true });
})();
