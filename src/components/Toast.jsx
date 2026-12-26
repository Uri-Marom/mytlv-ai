import { useApp } from "../ctx.js";
import Why from "./Why.jsx";

// Rendered inside the event sheet while it is open: a modal dialog makes
// everything outside itself unclickable, Undo included.
// quiet: the screen underneath already asks why.
export default function Toast({ quiet }) {
  const { msg, setMsg } = useApp();
  if (!msg) return null;
  return (
    <div className="toast" role="status" key={msg.key}><bdi>{msg.text}</bdi>
      {msg.actions?.map(a => <button key={a.label} onClick={() => { a.run(); setMsg(null); }}><bdi>{a.label}</bdi></button>)}
      {msg.why && !quiet && <Why id={msg.why} />}</div>
  );
}
