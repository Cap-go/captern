const el = (id: string) => document.getElementById(id)!;
const root = el("console");
const toggle = el("sections-toggle");
const mobile = matchMedia("(max-width: 767px)");

function setTheme(dark: boolean) {
  root.classList.toggle("dark", dark);
  el("theme").setAttribute("aria-pressed", String(dark));
}
function updateToggle() {
  const expanded = mobile.matches ? root.classList.contains("drawer") : !root.classList.contains("compact");
  const label = mobile.matches ? "Open menu" : expanded ? "Collapse sidebar" : "Expand sidebar";
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.setAttribute("aria-label", label);
  toggle.title = label;
}
export function closeMenu() {
  root.classList.remove("drawer");
  if (el("stage").inert) {
    el("stage").inert = false;
    toggle.focus();
  }
  updateToggle();
}

root.classList.toggle("compact", localStorage.getItem("captern.compact") === "true");
setTheme(localStorage.getItem("captern.theme") === "dark");
updateToggle();
el("theme").onclick = () => {
  const dark = !root.classList.contains("dark");
  setTheme(dark);
  localStorage.setItem("captern.theme", dark ? "dark" : "light");
};
toggle.onclick = () => {
  if (mobile.matches) {
    root.classList.add("drawer");
    el("stage").inert = true;
    el("close-drawer").focus();
  } else {
    localStorage.setItem("captern.compact", String(root.classList.toggle("compact")));
  }
  updateToggle();
};
el("close-drawer").onclick = el("shade").onclick = closeMenu;
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && root.classList.contains("drawer")) closeMenu();
});
mobile.addEventListener("change", closeMenu);
