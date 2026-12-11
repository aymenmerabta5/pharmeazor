/**
 * Inline scripts the root document renders before hydration.
 *
 * They are constants rather than literals inside `layout.tsx` so the CSP hash
 * mechanism in `next.config.ts` hashes exactly the bytes the page renders.
 */

export const THEME_BOOTSTRAP_SCRIPT =
  '(function(){try{var t=localStorage.getItem("theme");if(t!=="light"&&t!=="dark"&&t!=="system")t="light";if(t==="system")t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";var d=document.documentElement;d.classList.remove("light","dark");d.classList.add(t);if(t==="light"||t==="dark")d.style.colorScheme=t;}catch(e){document.documentElement.classList.add("light");}})();';

export const LOCALE_BOOTSTRAP_SCRIPT =
  '(function(){try{var pick=function(value){if(!value)return null;var base=String(value).split("-")[0].toLowerCase();return base==="en"||base==="fr"||base==="ar"?base:null;};var match=document.cookie.match(/(?:^|; )NEXT_LOCALE=([^;]*)/);var locale=pick(match?decodeURIComponent(match[1]):null);if(!locale){var languages=navigator.languages||[navigator.language];for(var i=0;i<languages.length&&!locale;i++)locale=pick(languages[i]);}if(!locale)locale="en";document.documentElement.lang=locale;document.documentElement.dir=locale==="ar"?"rtl":"ltr";}catch{}})();';
