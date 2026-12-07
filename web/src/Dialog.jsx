import { useLayoutEffect, useRef } from "react";

function onBackdrop(event) {
  if (event.target !== event.currentTarget) return false;
  const box = event.currentTarget.getBoundingClientRect();
  return event.clientX < box.left || event.clientX >= box.right ||
    event.clientY < box.top || event.clientY >= box.bottom;
}

export default function Dialog({ onDismiss, children, ...props }) {
  const ref = useRef(null);
  const pressedBackdrop = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog {...props} ref={ref}
      onCancel={event => { event.preventDefault(); onDismiss?.(); }}
      onPointerDown={event => { pressedBackdrop.current = onBackdrop(event); }}
      onPointerCancel={() => { pressedBackdrop.current = false; }}
      onClick={event => {
        if (pressedBackdrop.current && onBackdrop(event)) onDismiss?.();
        pressedBackdrop.current = false;
      }}>
      {children}
    </dialog>
  );
}
