(() => {
  const mode = new URLSearchParams(location.search).get("qa");
  if (mode === "storage") {
    Object.defineProperty(Storage.prototype, "getItem", {value() {throw new DOMException("denied", "SecurityError")}, configurable: true});
    Object.defineProperty(Storage.prototype, "setItem", {value() {throw new DOMException("denied", "SecurityError")}, configurable: true});
  }
  const original = window.fetch.bind(window);
  window.fetch = async (input, options = {}) => {
    const target = new URL(typeof input === "string" ? input : input.url, location.href);
    if (!target.pathname.startsWith("/api/")) return original(input, options);
    if ((options.method || "GET").toUpperCase() !== "GET") return new Response(JSON.stringify({error:"QA blocks all writes"}), {status:403, headers:{"Content-Type":"application/json"}});
    if (mode === "slow") await new Promise(resolve => setTimeout(resolve, 8000));
    if (mode === "configfail" && target.pathname === "/api/config") return new Response(JSON.stringify({error:"QA failure"}),{status:500,headers:{"Content-Type":"application/json"}});
    let result = target.pathname === "/api/config" ? {local:false, siteKey:"not-a-real-key"} :
      target.pathname === "/api/stats" ? {visible:false} : [];
    return new Response(JSON.stringify(result), {status:200,headers:{"Content-Type":"application/json"}});
  };
})();
