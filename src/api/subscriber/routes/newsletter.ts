export default {
  type: 'content-api',
  // Confirm and unsubscribe are POST only: email scanners open links by themselves.
  routes: [
    {
      method: 'POST',
      path: '/newsletter/subscribe',
      handler: 'subscriber.subscribe',
      config: { auth: false, policies: [] },
    },
    {
      method: 'POST',
      path: '/newsletter/confirm',
      handler: 'subscriber.confirm',
      config: { auth: false, policies: [] },
    },
    {
      method: 'POST',
      path: '/newsletter/unsubscribe',
      handler: 'subscriber.unsubscribe',
      config: { auth: false, policies: [] },
    },
    {
      method: 'GET',
      path: '/newsletter/preview',
      handler: 'subscriber.preview',
      config: { auth: false, policies: [] },
    },
  ],
}
