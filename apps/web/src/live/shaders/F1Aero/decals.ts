import { pi, tau } from "./maths";

export function graphics() {
  const page = document.createElement("canvas");
  page.width = 1024;
  page.height = 1280;
  const ctx = page.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.save();
  ctx.translate(512, 512);
  for (const radius of [383, 455]) {
    ctx.lineWidth = radius === 383 ? 4 : 2;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, tau);
    ctx.stroke();
  }
  for (let j = 0; j < 2; j++) {
    ctx.save();
    ctx.rotate(0.24 + j * pi);
    const word = j ? "R A C I N G" : "S L I C K   •   2 6";
    ctx.font = "italic 900 54px Arial";
    for (let i = 0; i < word.length; i++) {
      ctx.save();
      ctx.rotate((i - (word.length - 1) / 2) * 0.092);
      ctx.fillText(word[i]!, 0, -419);
      ctx.restore();
    }
    for (let i = 0; i < 6; i++) {
      ctx.rotate(0.045);
      ctx.fillRect(392, -79, 48, 8);
    }
    ctx.restore();
  }
  ctx.restore();
  ctx.translate(512, 1149);
  ctx.scale(1, 1.55);
  ctx.font = "italic 900 110px Arial";
  ctx.fillText("A E R O   /   2 6", 0, 0);
  return page;
}
