import { authAdmin, authLogin, authLogout, authMe, authRegister } from "./routes/auth.js";
import { apiDriven } from "./routes/driven.js";
import { apiNet, apiRoute } from "./routes/nets.js";
import { apiOwnPos, apiQuiet } from "./routes/positions.js";

export const ROUTES = {
  "/api/login": authLogin,
  "/api/register": authRegister,
  "/api/logout": authLogout,
  "/api/me": authMe,
  "/api/admin": authAdmin,
  "/api/net": apiNet,
  "/api/eigenpos": apiOwnPos,
  "/api/route": apiRoute,
  "/api/gereden": apiDriven,
  "/api/omloopgebruik": apiQuiet,
  "/api/melden": apiQuiet,
};
export { json } from "./routes/shared.js";
