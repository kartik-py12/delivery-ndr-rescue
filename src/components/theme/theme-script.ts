// Runs in <head> before first paint so a dark-mode user never sees a white flash.
// Choice is "light" | "dark" | "system" in localStorage; "system" follows the OS live.
export const THEME_KEY = "ndr-theme";

export const THEME_SCRIPT = `(function(){try{var k='${THEME_KEY}';var c=localStorage.getItem(k)||'system';var m=window.matchMedia('(prefers-color-scheme: dark)');var a=function(){var d=c==='dark'||(c==='system'&&m.matches);document.documentElement.classList.toggle('dark',d);};a();m.addEventListener('change',function(){c=localStorage.getItem(k)||'system';a();});}catch(e){}})();`;
