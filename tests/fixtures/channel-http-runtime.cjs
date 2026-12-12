// Load via NODE_OPTIONS for isolated HTTP suites with a disposable database.
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");

if (process.env.AUDIT_CLOCK_FILE) {
  const ActualDate = Date;
  const getTime = () => {
    try {
      const value = ActualDate.parse(readFileSync(process.env.AUDIT_CLOCK_FILE, "utf8"));
      if (Number.isFinite(value)) return value;
    } catch {}
    return ActualDate.now();
  };
  globalThis.Date = new Proxy(ActualDate, {
    apply: () => new ActualDate(getTime()).toString(),
    construct(target, values, instance) {
      return Reflect.construct(target, values.length ? values : [getTime()], instance);
    },
    get(target, property, receiver) {
      return property === "now" ? getTime : Reflect.get(target, property, receiver);
    }
  });
}

if (process.env.MESSAGE_DELIVERY_ENDPOINT === "https://braze-provider-fixture.invalid/") {
  const fetchBefore = fetch;
  globalThis.fetch = (request, init) => {
    const url = request instanceof Request ? request.url : String(request);
    if (url === process.env.MESSAGE_DELIVERY_ENDPOINT) {
      return Promise.resolve(Response.json({ status: "delivered", delivered: true, id: randomUUID() }));
    }
    if (!url.startsWith("http://127.0.0.1:") && !url.startsWith("http://localhost:")) {
      return Promise.reject(new Error("External fetch disabled in audit fixture"));
    }
    return fetchBefore(request, init);
  };
}
