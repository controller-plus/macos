// Capture only controller hardware. Never use display capture, camera access or the page URL.
export async function controllerPicture() {
  const remote = document.getElementById("remote");
  if (remote && !remote.hidden) {
    const bounds = remote.getBoundingClientRect(), wrapper = document.createElement("div");
    wrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    wrapper.style.cssText = `position:relative;width:${bounds.width}px;height:${bounds.height}px;background:#000;overflow:hidden`;
    const copy = source => {
      const clone = source.cloneNode(true), originals = [source, ...source.querySelectorAll("*")], copies = [clone, ...clone.querySelectorAll("*")];
      originals.forEach((node, i) => {
        if (node.namespaceURI === "http://www.w3.org/2000/svg" && node.tagName.toLowerCase() !== "svg") return;
        const style = getComputedStyle(node);
        copies[i].setAttribute("style", [...style].map(key => `${key}:${style.getPropertyValue(key)}`).join(";"));
        copies[i].removeAttribute("id");
        if(node instanceof HTMLCanvasElement){const image=document.createElement("img");image.src=node.toDataURL();image.setAttribute("style",copies[i].getAttribute("style"));copies[i].replaceWith(image);copies[i]=image;}
        if (node.namespaceURI === "http://www.w3.org/1999/xhtml") for (const side of ["::before", "::after"]) {
          const pseudo = getComputedStyle(node, side);
          if (["none", "normal"].includes(pseudo.content)) continue;
          const mark = document.createElement("span");
          mark.style.cssText = [...pseudo].map(key => key + ":" + pseudo.getPropertyValue(key)).join(";");
          mark.textContent = pseudo.content.replace(/^['"]|['"]$/g, "");
          if (side === "::before") copies[i].prepend(mark); else copies[i].append(mark);
        }
        if (node.scrollTop) {
          const contents = document.createElement("div");
          while (copies[i].firstChild) contents.append(copies[i].firstChild);
          contents.style.transform = "translateY(" + -node.scrollTop + "px)";
          copies[i].append(contents);
        }
      });
      return clone;
    };
    const clearPosition = clone => {
      // Computed styles contain logical aliases too; remove them before changing coordinates.
      for (const property of ["inset-inline-start", "inset-inline-end", "inset-block-start", "inset-block-end", "margin-inline-start", "margin-inline-end", "margin-block-start", "margin-block-end"]) clone.style.removeProperty(property);
    };
    const hardware = copy(remote); clearPosition(hardware);
    Object.assign(hardware.style, { position: "absolute", left: "0", right: "auto", top: "0", bottom: "auto", margin: "0", transform: "none" });
    wrapper.append(hardware);
    const status = document.getElementById("status-card"), r = status.getBoundingClientRect(), glass = copy(status);
    clearPosition(glass);
    Object.assign(glass.style, { position: "absolute", left: r.x - bounds.x + "px", top: r.y - bounds.y + "px", right: "auto", bottom: "auto", margin: "0" });
    wrapper.append(glass);
    const dataURL = blob => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
    const fonts = await Promise.all([["Pixel", "Silkscreen-Regular.ttf"], ["Text", "dm-sans-400.ttf"]].map(async ([family, file]) => {
      const response = await fetch(new URL("../assets/" + file, import.meta.url));
      if (!response.ok) throw new Error("Font unavailable");
      return `@font-face{font-family:${family};src:url('${await dataURL(await response.blob())}')} `;
    }));
    const style = document.createElement("style"); style.textContent = fonts.join(""); wrapper.prepend(style);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width}" height="${bounds.height}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(wrapper)}</foreignObject></svg>`;
    // A self-contained data URL keeps this canvas readable in Chrome; unsupported browsers fall back to manual screenshots.
    const image = new Image(); image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); await image.decode();
    const canvas = document.createElement("canvas"); canvas.width = Math.ceil(bounds.width * 2); canvas.height = Math.ceil(bounds.height * 2);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Picture unavailable")), "image/png"));
  }
  const source = [...document.querySelectorAll("#pad:not([hidden]) canvas,#surface:not([hidden])")].filter(c => c.width && c.height);
  if (!source.length) throw new Error("No controller picture");
  const canvas = document.createElement("canvas"), bounds = source[0].getBoundingClientRect();
  canvas.width = Math.ceil(bounds.width * 2); canvas.height = Math.ceil(bounds.height * 2);
  const ctx = canvas.getContext("2d"); ctx.fillStyle = "#000"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const layer of source) ctx.drawImage(layer, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Picture unavailable")), "image/png"));
}
