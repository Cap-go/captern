import { readFile } from "node:fs/promises";

// An SVG loaded as an image can keep animating after the page switches to reduced motion.
export async function GET() {
  const scene = await readFile("public/images/lighthouse.svg", "utf8");
  const still = scene.replace(/<style id="motion">[\s\S]*?<\/style>/, "");
  if (still.includes("@keyframes")) throw new Error("The still lighthouse contains animation");
  return new Response(still, { headers: { "Content-Type": "image/svg+xml" } });
}
