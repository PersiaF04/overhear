import { Landing } from "./Landing.tsx";
import { Room } from "./Room.tsx";
import { SetPassword } from "./features/auth/SetPassword.tsx";
import { usePath } from "./lib/nav.ts";

export default function App() {
  const path = usePath();
  if (path === "/account/password") return <SetPassword />;
  const m = /^\/r\/([A-Za-z0-9]{5})\/?$/.exec(path);
  return m ? <Room key={m[1]} roomId={m[1].toUpperCase()} /> : <Landing />;
}
