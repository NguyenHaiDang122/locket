'use strict';

const { sendJson } = require('../middleware/httpHelpers');
const { requireInternalProxySecret } = require('../middleware/auth');

class InternalController {
  constructor({ config, adminService }) {
    this.config = config;
    this.adminService = adminService;
  }

  approvedList(req, res) {
    if (!requireInternalProxySecret(req, res, this.config)) return;
    const data = this.adminService.getProxyApprovedSnapshot();
    return sendJson(res, 200, { ok: true, data });
  }
}

module.exports = { InternalController };
