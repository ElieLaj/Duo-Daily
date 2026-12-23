import { onDeactivated, ref, shallowRef, watchPostEffect } from 'vue';

// Mesurer le lien une fois par changement de cible, jamais à chaque mouvement de souris.
export function useHighlight(fallback) {
  const origin = ref(null);
  const hovered = shallowRef(null);
  const focused = shallowRef(null);
  const box = ref(null);
  const events = {
    pointerenter(event) {
      if (event.pointerType !== 'touch') hovered.value = event.currentTarget;
    },
    pointerleave() { hovered.value = null; },
    pointercancel() { hovered.value = null; },
    focus(event) {
      if (event.currentTarget.matches(':focus-visible')) {
        hovered.value = null;
        focused.value = event.currentTarget;
      }
    },
    blur() { focused.value = null; },
  };

  function reset() {
    hovered.value = focused.value = null;
  }
  onDeactivated(reset);
  watchPostEffect(cleanup => {
    const root = origin.value;
    if (!root) reset();
    const target = hovered.value || focused.value || (root && fallback?.(root));
    if (!root || !target) {
      box.value = null;
      return;
    }
    function measure() {
      if (!target.isConnected) {
        reset();
        return;
      }
      const base = root.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      box.value = {
        x: rect.left - base.left + rect.width / 2, y: rect.top - base.top,
        width: rect.width, height: rect.height, containerWidth: base.width,
      };
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    observer.observe(root);
    cleanup(() => observer.disconnect());
  });

  return { origin, box, events };
}
