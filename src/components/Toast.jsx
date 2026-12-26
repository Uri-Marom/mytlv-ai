import { useApp } from "../ctx.js";
import Why, { WhyPlace } from "./Why.jsx";

// Rendered inside the event sheet while it is open: a modal dialog makes
// everything outside itself unclickable, Undo included.
// quiet: the screen underneath already asks why (true, or about this one event).
export default function Toast({ quiet }) {
  const { msg, setMsg } = useApp();
  if (!msg) return null;
  return (
    <div className="toast" role="status" key={msg.key}><bdi>{msg.text}</bdi>
      {msg.actions?.map(a => <button key={a.label} onClick={() => { setMsg(null); a.run(); }}><bdi>{a.label}</bdi></button>)}
      {msg.why && quiet !== true && quiet !== msg.why && <Why id={msg.why} />}{msg.place && <WhyPlace p={msg.place} />}</div>
  );
}
