/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-7e5eb42b'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "d388d82e4c1b8e73d38f02c1ec48fd88"
  }, {
    "url": "pwa-512x512.png",
    "revision": "28f51efd78de14ce4e69bab605c64407"
  }, {
    "url": "pwa-192x192.png",
    "revision": "a174142f7df4b3901941629a230dba2b"
  }, {
    "url": "index.html",
    "revision": "d0dd74184411565331c4cd6fd19ea79c"
  }, {
    "url": "icon.svg",
    "revision": "8c2fdeb7d0360d8d61af6129801f236f"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "a8155ed27dc04653c8144c9390972ede"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/maplibre-gl-worker-B9FtPRkf.mjs",
    "revision": null
  }, {
    "url": "assets/index-D5CLchDN.js",
    "revision": null
  }, {
    "url": "assets/index-CiugjtD1.css",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261128-235337_c1dfca58.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261128-235323_da0f9799.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261128-234153_49ccfd7e.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261128-233256_c18db77d.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261128-233248_b6803a0c.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261128-233106_7373a80b.png",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "a8155ed27dc04653c8144c9390972ede"
  }, {
    "url": "icon.svg",
    "revision": "8c2fdeb7d0360d8d61af6129801f236f"
  }, {
    "url": "pwa-192x192.png",
    "revision": "a174142f7df4b3901941629a230dba2b"
  }, {
    "url": "pwa-512x512.png",
    "revision": "28f51efd78de14ce4e69bab605c64407"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "d388d82e4c1b8e73d38f02c1ec48fd88"
  }, {
    "url": "manifest.webmanifest",
    "revision": "6304c2b88af527f22e481fe53b0c453c"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/mesh-ws/, /^\/api/]
  }));

}));
