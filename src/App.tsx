import { Landing } from "./Landing.tsx";
import { Room } from "./Room.tsx";
import { usePath } from "./lib/nav.ts";

export default function App() {
  const path = usePath();
  const m = /^\/r\/([A-Za-z0-9]{5})\/?$/.exec(path);
  return m ? <Room key={m[1]} roomId={m[1].toUpperCase()} /> : <Landing />;
}
