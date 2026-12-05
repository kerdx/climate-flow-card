// Style blocks shared by the card, the editor and the dialogs.
//
// Each constant is a self-contained CSS fragment that a render or a dialog
// interpolates into its own style element, so a rule is written once and
// applies wherever the markup appears.

// The compact slider paints its track with a gradient, so the current value
// has to reach the CSS as a percentage of the entity's own range.
export const sliderFillPercent = (slider) => {
  const min = Number(slider?.min), max = Number(slider?.max), value = Number(slider?.value);
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(value) || max <= min) return 100;
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
};
export const paintSliderFill = (slider) => {
  if (slider?.style?.setProperty) slider.style.setProperty('--fill', `${sliderFillPercent(slider)}%`);
  return slider;
};

// Buttons share a small theme-aware state layer so hover and press feedback is
// visible in every layout, editor and dialog without replacing semantic fills.
export const BUTTON_FEEDBACK_CSS = `
  button:not(:disabled):not([role="slider"]){cursor:pointer;transition:background-color .14s ease,border-color .14s ease,color .14s ease,box-shadow .14s ease}
  @media (hover:hover) and (pointer:fine){button:not(:disabled):not([role="slider"]):hover{box-shadow:inset 0 0 0 999px color-mix(in srgb,currentColor 8%,transparent)}}
  button:not(:disabled):not([role="slider"]):active,.days label:active .day,.range-toggle:active .day{box-shadow:inset 0 0 0 999px color-mix(in srgb,currentColor 16%,transparent);transition-duration:0s}
  .days .day,.range-toggle .day{transition:background .15s ease,color .15s ease,box-shadow .14s ease}
  @media (hover:hover) and (pointer:fine){.days label:hover .day,.range-toggle:hover .day{box-shadow:inset 0 0 0 999px color-mix(in srgb,currentColor 8%,transparent)}}
  button:disabled{opacity:.45;cursor:default}
  button:focus-visible{outline:2px solid var(--climate-flow-accent-color,var(--primary-color));outline-offset:2px}
  @media (prefers-reduced-motion:reduce){button,.days .day,.range-toggle .day{transition:none!important}}
`;

// A bright fire badge distinguishes an actual heating call from an enabled
// thermostat: an amber disc with a white flame that keeps pulsing a warm glow
// while heat is being requested. The card-wide motion toggle and reduced-motion
// preference both stop the pulse but keep the badge, so the state stays visible.
export const HEATING_INDICATOR_CSS = `
  .icon{position:relative;overflow:visible;--cf-heating-glow:rgba(242,106,10,.65)}
  .activity-indicator{display:none;position:absolute;right:-5px;bottom:-5px;z-index:2;width:22px;height:22px;place-items:center;box-sizing:border-box;border:2px solid var(--cf-card-surface,var(--climate-flow-pill-background,var(--ha-card-background,var(--card-background-color))));border-radius:50%;background:radial-gradient(circle at 50% 28%,#ffc46e,#ff8f26 58%,#f26a0a);color:#fff}
  .activity-indicator ha-icon{--mdc-icon-size:15px;display:block;filter:drop-shadow(0 1px 1px rgba(120,45,0,.6))}
  .icon[data-heating="true"] .activity-indicator{display:grid;box-shadow:0 0 0 2px color-mix(in srgb,#ff8f26 45%,transparent),0 0 12px var(--cf-heating-glow);animation:cf-heating-pulse 1.6s ease-in-out infinite}
  .icon[data-heating="true"]{box-shadow:0 0 0 3px color-mix(in srgb,#ff8f26 38%,transparent),0 0 16px -2px var(--cf-heating-glow)}
  @keyframes cf-heating-pulse{0%,100%{transform:scale(1);box-shadow:0 0 0 2px color-mix(in srgb,#ff8f26 45%,transparent),0 0 12px var(--cf-heating-glow)}50%{transform:scale(1.18);box-shadow:0 0 0 4px color-mix(in srgb,#ff8f26 26%,transparent),0 0 20px 2px var(--cf-heating-glow)}}
  @container climate-flow-card (max-width:320px){.activity-indicator{width:20px;height:20px;right:-4px;bottom:-4px}.activity-indicator ha-icon{--mdc-icon-size:13px}}
  @container climate-flow-card (min-width:421px){.activity-indicator{width:25px;height:25px;right:-6px;bottom:-6px}.activity-indicator ha-icon{--mdc-icon-size:17px}}
  @container climate-flow-card (max-width:260px){.activity-indicator{width:17px;height:17px;right:-2px;bottom:-2px}.activity-indicator ha-icon{--mdc-icon-size:11px}}
  @media(prefers-reduced-motion:reduce){.activity-indicator{animation:none!important}}
`;

// Editor chrome: section cards with a label/description row and the control
// on the right, the same vocabulary as the Home Assistant sections UI.
export const EDITOR_CSS = `
  :host{display:block;color:var(--primary-text-color);font-family:var(--paper-font-body1_-_font-family,inherit)}
  .ed{display:flex;flex-direction:column;gap:12px;padding:4px 2px 8px}
  .ed-sec{background:var(--secondary-background-color);border:1px solid var(--divider-color);border-radius:16px;padding:10px 16px 14px}
  .ed-sec h3{margin:8px 0 2px;font-size:14px;font-weight:600}
  .ed-row{display:flex;align-items:center;justify-content:space-between;gap:10px 16px;flex-wrap:wrap;padding:9px 0;border-top:1px solid var(--divider-color)}
  .ed-sec h3 + .ed-row{border-top:0}
  .ed-txt{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 180px}
  .ed-lbl{font-size:14px;font-weight:500}
  .ed-help{font-size:12px;color:var(--cf-muted-text,var(--secondary-text-color));line-height:1.35}
  .ed-input{flex:1 1 160px;max-width:260px;min-width:0;font:inherit;font-size:14px;color:var(--primary-text-color);background:var(--card-background-color,var(--ha-card-background));border:1px solid var(--divider-color);border-radius:10px;padding:9px 10px}
  .ed-input::placeholder{color:var(--cf-muted-text,var(--secondary-text-color))}
  .ed-input:focus-visible{outline:2px solid var(--primary-color);outline-offset:1px;border-color:transparent}
  ha-entity-picker{flex:1 1 200px;max-width:320px;min-width:0}
  .sw{appearance:none;-webkit-appearance:none;flex:0 0 auto;position:relative;width:42px;height:24px;border-radius:999px;background:var(--divider-color);border:0;margin:0;cursor:pointer;transition:background .2s}
  .sw::after{content:'';position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:var(--text-primary-color,#fff);transition:transform .2s}
  .sw:checked{background:var(--climate-flow-accent-color,var(--primary-color))}
  .sw:checked::after{transform:translateX(18px)}
  .sw:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px}
  .ed-seg{display:inline-flex;gap:3px;background:var(--card-background-color,var(--ha-card-background));border:1px solid var(--divider-color);border-radius:999px;padding:3px;flex:0 0 auto}
  .ed-seg button{font:inherit;font-size:13px;font-weight:600;color:var(--cf-muted-text,var(--secondary-text-color));background:transparent;border:0;border-radius:999px;padding:6px 16px;cursor:pointer}
  .ed-seg button[aria-pressed="true"]{background:var(--climate-flow-accent-color,var(--primary-color));color:var(--cf-on-accent,var(--text-primary-color,#fff))}
  .ed-seg button:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px}
  .ed-color{display:flex;align-items:center;gap:10px;flex:0 0 auto}
  .ed-color input[type=color]{width:46px;height:32px;padding:2px;border:1px solid var(--divider-color);border-radius:10px;background:var(--card-background-color,var(--ha-card-background));cursor:pointer}
  .ed-color input[type=color]:focus-visible{outline:2px solid var(--primary-color);outline-offset:1px}
  .ed-color button{font:inherit;font-size:12px;font-weight:600;padding:7px 12px;border-radius:999px;border:1px solid var(--divider-color);background:var(--card-background-color,var(--ha-card-background));color:var(--primary-text-color);cursor:pointer}
  .ed-color button:disabled{opacity:.45;cursor:default}
  .ed-color button:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px}
  .preview{pointer-events:none}
  @media(max-width:520px){.ed-row{flex-direction:column;align-items:stretch}.ed-input,ha-entity-picker{max-width:none}}
  ${BUTTON_FEEDBACK_CSS}
`;
