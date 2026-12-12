import { render } from "@solidjs/web";

import App from "./app";
import "./index.css";

const root = document.getElementById("root");

if (root === null) {
  throw new Error("The #root element is missing from index.html.");
}

render(() => <App />, root);
