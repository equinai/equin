// LibreOffice, installed when the user opts in. Host-only, like every `deps/`
// barrel; collected into infra/deps' registry through the `default` array.
import { libreoffice } from "./internal/libreoffice";

export { libreoffice, libreofficePaths } from "./internal/libreoffice";

export default [libreoffice];
