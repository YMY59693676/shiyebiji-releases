(() => {
  const home = document.getElementById("home");
  if (!home || home.querySelector(".home-variants")) return;

  const key = "paper-workspace-home-variant-v1";
  const names = ["侧栏", "留白", "展架", "目录"];
  const picker = document.createElement("div");
  picker.className = "home-variants";
  picker.setAttribute("role", "group");
  picker.setAttribute("aria-label", "首页设计方案");
  const label = document.createElement("span");
  label.className = "home-variants-label";
  label.textContent = "首页方案";
  picker.append(label);

  function choose(value, remember = true) {
    home.dataset.variant = String(value);
    for (const button of picker.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.variant === String(value)));
    }
    if (remember) {
      try { localStorage.setItem(key, String(value)); } catch { /* Browser storage can be unavailable. */ }
    }
  }

  for (const [index, name] of names.entries()) {
    const button = document.createElement("button");
    const value = index + 1;
    button.type = "button";
    button.dataset.variant = String(value);
    button.setAttribute("aria-label", `方案 ${value}：${name}`);
    button.textContent = `${String(value).padStart(2, "0")} ${name}`;
    button.addEventListener("click", () => choose(value));
    picker.append(button);
  }
  home.append(picker);
  let saved = "1";
  try { saved = localStorage.getItem(key) || saved; } catch { /* Use the first preview when storage is unavailable. */ }
  choose(["1", "2", "3", "4"].includes(saved) ? saved : "1", false);
})();
