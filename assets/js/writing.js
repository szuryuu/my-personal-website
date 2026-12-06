(() => {
  /** A section counts as current once its top passes this share of the viewport. */
  const CURRENT_AT = 0.35;

  // The list: filter by topic and say how many show.
  const list = document.querySelector("[data-writing]");
  if (list) {
    const items = [...list.querySelectorAll("[data-article]")];
    const shown = list.querySelector("[data-writing-shown]");
    const buttons = [...list.querySelectorAll("[data-topic-filter]")];
    for (const button of buttons) {
      button.addEventListener("click", () => {
        const topic = button.dataset.topicFilter;
        for (const other of buttons) {
          other.classList.toggle("is-active", other === button);
          other.setAttribute("aria-pressed", String(other === button));
        }
        items.forEach((item) => item.classList.toggle("is-filtered-out", topic !== "All" && item.dataset.topic !== topic));
        shown.textContent = String(items.filter((item) => !item.classList.contains("is-filtered-out")).length);
      });
    }
  }

  // An article: which numbered section is current, and how far through the reader is.
  const article = document.querySelector("[data-article-page]");
  const readout = document.querySelector(".reading-readout");
  if (!article || !readout) return;
  const sections = [...article.querySelectorAll(".article-section")];
  const body = article.querySelector(".article-body");
  const section = readout.querySelector("[data-reading-section]");
  const percent = readout.querySelector("[data-reading-percent]");
  readout.querySelector("[data-reading-total]").textContent = String(sections.length).padStart(2, "0");
  let frame;
  const read = () => {
    frame = undefined;
    const index = sections.filter((node) => node.getBoundingClientRect().top < innerHeight * CURRENT_AT).length;
    const box = body.getBoundingClientRect();
    section.textContent = String(Math.max(1, index)).padStart(2, "0");
    percent.textContent = String(Math.round(Math.min(1, Math.max(0, (innerHeight - box.top) / box.height)) * 100));
  };
  addEventListener("scroll", () => (frame ??= requestAnimationFrame(read)), { passive: true });
  addEventListener("resize", () => (frame ??= requestAnimationFrame(read)));
  read();
})();
