import { Fragment, useState, type KeyboardEvent } from 'react';

const names: Record<string, string> = {
  Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Enter: 'Enter', Delete: 'Delete', Insert: 'Insert', Backspace: 'Backspace',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  Comma: ',', Period: '.', Minus: '-', Equal: '=', Slash: '/', Backquote: '`',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
};

function keyName(code: string) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return 'num' + code.slice(6);
  if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
  return names[code];
}

export function HotkeyRecorder({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  const [recording, setRecording] = useState(false);
  const [prompt, setPrompt] = useState('');

  function capture(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.key === 'Escape') {
      event.currentTarget.blur();
      return;
    }
    const modifiers = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift',
      event.metaKey && 'Super'].filter(Boolean);
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) {
      setPrompt(modifiers.join(' + ').replace('Control', 'Ctrl') + ' + …');
      return;
    }
    const key = keyName(event.code);
    if (!key || (!modifiers.length && !/^F\d+$/.test(key))) {
      setPrompt('请按组合键或功能键');
      return;
    }
    onChange([...modifiers, key].join('+'));
    event.currentTarget.blur();
  }

  return (
    <button type="button" aria-label="录制快捷启动热键" className="hotkey-recorder"
      onFocus={() => { setRecording(true); setPrompt(''); }}
      onBlur={() => setRecording(false)} onKeyDown={capture}
      onKeyUp={event => { if (!event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) setPrompt(''); }}>
      {recording ? prompt || '按下组合键 · Esc 取消' : value.split('+').map((key, index) => (
        <Fragment key={index}>{index > 0 && '+'}<kbd>{key === 'Control' ? 'Ctrl' : key}</kbd></Fragment>
      ))}
    </button>
  );
}
