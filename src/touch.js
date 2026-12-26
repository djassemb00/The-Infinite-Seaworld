const JOYSTICK_RADIUS = 32;

export function bindTouchControls(player, onDungeon, onInteract) {
  const joystick = document.querySelector('#joystick');
  const knob = document.querySelector('#joystick-knob');
  if (!joystick || !knob) return;

  let activePointer = null;

  const resetJoystick = () => {
    activePointer = null;
    knob.style.transform = 'translate(0px, 0px)';
    player.setTouchMovement(0, 0);
  };

  const moveJoystick = (event) => {
    const rect = joystick.getBoundingClientRect();
    let x = event.clientX - (rect.left + rect.width / 2);
    let y = event.clientY - (rect.top + rect.height / 2);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const distance = Math.hypot(x, y);
    if (distance > JOYSTICK_RADIUS) {
      const scale = JOYSTICK_RADIUS / distance;
      x *= scale;
      y *= scale;
    }
    knob.style.transform = `translate(${x}px, ${y}px)`;
    player.setTouchMovement(x / JOYSTICK_RADIUS, -y / JOYSTICK_RADIUS);
  };

  const releaseJoystick = (event) => {
    if (activePointer === null || event.pointerId !== activePointer) return;
    resetJoystick();
  };

  joystick.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (activePointer !== null) return;
    activePointer = event.pointerId;
    joystick.setPointerCapture(event.pointerId);
    moveJoystick(event);
  });
  joystick.addEventListener('pointermove', (event) => {
    if (event.pointerId === activePointer) moveJoystick(event);
  });
  joystick.addEventListener('pointerup', releaseJoystick);
  joystick.addEventListener('pointercancel', releaseJoystick);
  joystick.addEventListener('lostpointercapture', releaseJoystick);
  if (typeof window !== 'undefined') window.addEventListener('blur', resetJoystick);

  const bindVerticalButton = (selector, code) => {
    const button = document.querySelector(selector);
    if (!button) return;
    let buttonPointer = null;
    const release = () => {
      buttonPointer = null;
      player.setVirtualKey(code, false);
    };
    const releasePointer = (event) => {
      if (event.pointerId !== buttonPointer) return;
      release();
    };

    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (buttonPointer !== null) return;
      buttonPointer = event.pointerId;
      button.setPointerCapture(event.pointerId);
      player.setVirtualKey(code, true);
    });
    button.addEventListener('pointerup', releasePointer);
    button.addEventListener('pointercancel', releasePointer);
    button.addEventListener('lostpointercapture', releasePointer);
    if (typeof window !== 'undefined') window.addEventListener('blur', release);
  };

  bindVerticalButton('#ascend-button', 'Space');
  bindVerticalButton('#descend-button', 'KeyC');
  bindVerticalButton('#sprint-button', 'ShiftLeft');

  const dungeonButton = document.querySelector('#dungeon-button');
  if (dungeonButton && onDungeon) dungeonButton.addEventListener('click', onDungeon);

  const interactButton = document.querySelector('#interact-button');
  if (interactButton && onInteract) interactButton.addEventListener('click', onInteract);
}
