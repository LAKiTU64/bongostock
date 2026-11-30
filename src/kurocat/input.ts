const keyAliases: Readonly<Record<string, string>> = Object.freeze({
  BackQuote: 'Backquote',
  BackSlash: 'Backslash',
  LeftBracket: 'BracketLeft',
  RightBracket: 'BracketRight',
  SemiColon: 'Semicolon',
  Dot: 'Period',
  Return: 'Enter',
  KpReturn: 'NumpadEnter',
  LeftArrow: 'ArrowLeft',
  RightArrow: 'ArrowRight',
  UpArrow: 'ArrowUp',
  DownArrow: 'ArrowDown',
  Alt: 'AltLeft',
  AltGr: 'AltRight',
  Control: 'ControlLeft',
  Meta: 'MetaLeft',
  Shift: 'ShiftLeft',
})

const sharedKeys = new Set([
  'Escape',
  'Backspace',
  'Tab',
  'CapsLock',
  'Minus',
  'Equal',
  'Quote',
  'Comma',
  'Slash',
  'Space',
  'AltLeft',
  'AltRight',
  'ControlLeft',
  'ControlRight',
  'MetaLeft',
  'MetaRight',
  'ShiftLeft',
  'ShiftRight',
])

export function kurocatKeyCode(nativeKey: string) {
  if (/^Num\d$/.test(nativeKey)) return `Digit${nativeKey[3]}`
  if (/^Key[A-Z]$/.test(nativeKey) || sharedKeys.has(nativeKey)) return nativeKey

  // The upstream mapper picks a random cap for unknown keys. Only call it
  // for physical keys that have a cap in the preview keyboard.
  return Object.prototype.hasOwnProperty.call(keyAliases, nativeKey) ? keyAliases[nativeKey] : undefined
}
