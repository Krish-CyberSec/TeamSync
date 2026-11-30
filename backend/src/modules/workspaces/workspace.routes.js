
import { Router } from "express";

import { authenticate } from "../../middleware/auth.middleware.js";
import { requireTrustedOrigin } from "../../middleware/origin.middleware.js";
import {
  createWorkspaceController,
  getUserWorkspacesController,
  getWorkspaceDetailsController,
  updateWorkspaceController,
  deleteWorkspaceController,
  getWorkspaceMembersController,
  inviteWorkspaceMemberController,
  acceptWorkspaceInvitationController,
  declineWorkspaceInvitationController,
  cancelWorkspaceInvitationController
} from "./workspace.controller.js";
const router = Router();

// Create a workspace for the authenticated user.
router.post(
  "/",
  requireTrustedOrigin,
  authenticate,
  createWorkspaceController
);

router.get(
    "/:workspaceId/members",
    authenticate,
    getWorkspaceMembersController
);

router.get(
  "/",
  authenticate,
  getUserWorkspacesController
);

router.get(
  "/:workspaceId",
  authenticate,
  getWorkspaceDetailsController
);


router.patch(
  "/:workspaceId",
  authenticate,
  updateWorkspaceController
);

router.delete(
  "/:workspaceId",
  authenticate,
  deleteWorkspaceController
);

router.post(
    "/:workspaceId/invitations",
    requireTrustedOrigin,
    authenticate,
    inviteWorkspaceMemberController
);

router.post(
    "/:workspaceId/invitations/:invitationId/accept",
    requireTrustedOrigin,
    authenticate,
    acceptWorkspaceInvitationController
);

router.post(
    "/:workspaceId/invitations/:invitationId/decline",
    requireTrustedOrigin,
    authenticate,
    declineWorkspaceInvitationController
);

router.post(
    "/:workspaceId/invitations/:invitationId/cancel",
    requireTrustedOrigin,
    authenticate,
    cancelWorkspaceInvitationController
);

export default router;
