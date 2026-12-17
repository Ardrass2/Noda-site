const prefix = 'noda:' + self.registration.scope + ':';
const version = prefix + '5';
const shell = ['./','./index.html','./style.css','./transport.js','./seal.js','./transfer.js','./art.js','./app.js',
  './manifest.webmanifest','./icon.svg','./icon-192.png','./icon-512.png'];
const paths = new Set(shell.map(path => new URL(path,self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(shell.map(path => new Request(path,{cache:'reload'})))));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== version).map(key => caches.delete(key)))));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !paths.has(event.request.url)) return;
  event.respondWith(caches.open(version).then(async cache =>
    (await cache.match(event.request)) || fetch(event.request)));
});
