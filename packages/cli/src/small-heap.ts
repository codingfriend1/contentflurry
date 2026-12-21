import { setFlagsFromString } from "node:v8";

// Node keeps a lot of room for objects that are soon thrown away, up to 100 MB beside the 50 MB a site
// uses. Small hosting plans count all of it, so ask for a tidier heap (D-243). It has to come before the
// rest is loaded, so this file is the first import of whatever starts a site.
setFlagsFromString("--optimize-for-size");
