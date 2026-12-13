export default ({ env }) => [
  'strapi::logger',
  'strapi::errors',
  {
    name: 'strapi::security',
    config: {
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'connect-src': ["'self'", 'https:'],
          'img-src': ["'self'", 'data:', 'blob:', 'market-assets.strapi.io', 'res.cloudinary.com'],
          'media-src': [
            "'self'",
            'data:',
            'blob:',
            'market-assets.strapi.io',
            'res.cloudinary.com',
          ],
          upgradeInsecureRequests: null,
        },
      },
    },
  },
  {
    // Only the website may call Strapi from a browser. The default allows any
    // site, including the demos that share this domain with the admin.
    name: 'strapi::cors',
    config: {
      origin: [new URL(env('CLIENT_URL', 'http://localhost:5173')).origin],
    },
  },
  'strapi::poweredBy',
  'strapi::query',
  'global::protect-drafts',
  'strapi::body',
  'strapi::session',
  'strapi::favicon',
  'strapi::public',
];
