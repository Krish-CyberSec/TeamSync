
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";

import { env } from "../../src/config/env.js";
import app from "../../src/app.js";

import User from "../../src/modules/users/user.model.js";
import Session from "../../src/modules/auth/session.model.js";
import Workspace from "../../src/modules/workspaces/workspace.model.js";
import WorkspaceMember from "../../src/modules/workspaces/workspace-member.model.js";

let server;
let baseUrl;

const testEmails = [];

before(async () => {
    await mongoose.connect(env.MONGO_URI, {
        dbName: "teamsync_test",
    });

    app.set("trust proxy", "loopback");

    server = app.listen(0);

    await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
    });

    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (testEmails.length > 0) {
        const users = await User.find({
            email: { $in: testEmails },
        }).select("_id");

        const userIds = users.map((user) => user._id);

        if (userIds.length > 0) {
            await WorkspaceMember.deleteMany({
                user: { $in: userIds },
            });

            await Workspace.deleteMany({
                createdBy: { $in: userIds },
            });

            await Session.deleteMany({
                user: { $in: userIds },
            });

            await User.deleteMany({
                _id: { $in: userIds },
            });
        }
    }

    if (server?.listening) {
        await new Promise((resolve, reject) => {
            server.close((error) => {
                if (error) reject(error);
                else resolve();
            });
        });
    }

    if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
    }
});

// Create a registered and authenticated user.
const createAuthenticatedUser = async () => {
    const credentials = {
        name: "Workspace Invitation Decline Test User",
        email: `decline-${randomUUID()}@example.com`,
        password: "StrongPassword123!",
    };

    testEmails.push(credentials.email);

    const registration = await fetch(
        `${baseUrl}/api/v1/auth/register`,
        {
            method: "POST",
            headers: {
                Origin: env.CLIENT_URL,
                "Content-Type": "application/json",
            },
            body: JSON.stringify(credentials),
        }
    );

    assert.equal(registration.status, 201);

    const login = await fetch(
        `${baseUrl}/api/v1/auth/login`,
        {
            method: "POST",
            headers: {
                Origin: env.CLIENT_URL,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                email: credentials.email,
                password: credentials.password,
            }),
        }
    );

    assert.equal(login.status, 200);

    const body = await login.json();

    return {
        userId: body.data.user.id,
        accessToken: body.data.accessToken,
        email: credentials.email,
    };
};

// Create a workspace owned by the authenticated user.
const createWorkspace = async (accessToken) => {
    const slug = `decline-${randomUUID()}`;

    const response = await fetch(
        `${baseUrl}/api/v1/workspaces`,
        {
            method: "POST",
            headers: {
                Origin: env.CLIENT_URL,
                "Content-Type": "application/json",
                Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({
                name: "Invitation Decline Test Workspace",
                slug,
                description: "Workspace for decline tests",
            }),
        }
    );

    assert.equal(response.status, 201);

    const workspace = await Workspace.findOne({ slug });

    assert.ok(workspace);

    return workspace;
};

// Create a pending invitation for a registered user.
const createPendingInvitation = async (
    workspaceId,
    ownerAccessToken,
    invitee
) => {
    const response = await fetch(
        `${baseUrl}/api/v1/workspaces/${workspaceId}/invitations`,
        {
            method: "POST",
            headers: {
                Origin: env.CLIENT_URL,
                "Content-Type": "application/json",
                Authorization: `Bearer ${ownerAccessToken}`,
            },
            body: JSON.stringify({
                email: invitee.email,
            }),
        }
    );

    assert.equal(response.status, 201);

    const invitation = await WorkspaceMember.findOne({
        workspace: workspaceId,
        user: invitee.userId,
        status: "PENDING",
    });

    assert.ok(invitation);

    return invitation;
};

// Decline an invitation.
const declineInvitation = async (
    workspaceId,
    invitationId,
    accessToken
) => {
    const headers = {
        Origin: env.CLIENT_URL,
    };

    if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
    }

    return fetch(
        `${baseUrl}/api/v1/workspaces/${workspaceId}/invitations/${invitationId}/decline`,
        {
            method: "POST",
            headers,
        }
    );
};

// Cancel a pending invitation.
const cancelInvitation = async (
    workspaceId,
    invitationId,
    accessToken
) => {
    const headers = {
        Origin: env.CLIENT_URL,
    };

    if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
    }

    return fetch(
        `${baseUrl}/api/v1/workspaces/${workspaceId}/invitations/${invitationId}/cancel`,
        {
            method: "POST",
            headers,
        }
    );
};

// Accept an invitation, used to prepare an already accepted state.
const acceptInvitation = async (
    workspaceId,
    invitationId,
    accessToken
) => {
    return fetch(
        `${baseUrl}/api/v1/workspaces/${workspaceId}/invitations/${invitationId}/accept`,
        {
            method: "POST",
            headers: {
                Origin: env.CLIENT_URL,
                Authorization: `Bearer ${accessToken}`,
            },
        }
    );
};


// Test 1: Workspace owner can cancel a pending invitation.
test("Workspace owner can cancel a pending invitation", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    const response = await cancelInvitation(
        workspace._id,
        invitation._id,
        owner.accessToken
    );

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.equal(body.success, true);
    assert.equal(body.invitation.status, "CANCELLED");
    assert.ok(body.invitation.cancelledAt);

    const cancelledInvitation = await WorkspaceMember.findById(
        invitation._id
    );

    assert.equal(cancelledInvitation.status, "CANCELLED");
    assert.ok(cancelledInvitation.cancelledAt);
    assert.equal(cancelledInvitation.acceptedAt, null);
    assert.equal(cancelledInvitation.declinedAt, null);
    assert.equal(cancelledInvitation.joinedAt, null);
});

// Test 2: Workspace admin can cancel a pending invitation.
test("Workspace admin can cancel a pending invitation", async () => {
    const owner = await createAuthenticatedUser();
    const admin = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    // Add the admin as an accepted workspace member.
    await WorkspaceMember.create({
        workspace: workspace._id,
        user: admin.userId,
        role: "ADMIN",
        status: "ACCEPTED",
        acceptedAt: new Date(),
        joinedAt: new Date(),
    });

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    const response = await cancelInvitation(
        workspace._id,
        invitation._id,
        admin.accessToken
    );

    assert.equal(response.status, 200);

    const body = await response.json();

    assert.equal(body.success, true);
    assert.equal(body.invitation.status, "CANCELLED");
    assert.ok(body.invitation.cancelledAt);

    const cancelledInvitation = await WorkspaceMember.findById(
        invitation._id
    );

    assert.equal(cancelledInvitation.status, "CANCELLED");
    assert.ok(cancelledInvitation.cancelledAt);
});

// Test 3: Ordinary workspace member cannot cancel an invitation.
test("Workspace member cannot cancel a pending invitation", async () => {
    const owner = await createAuthenticatedUser();
    const member = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    // Add an ordinary accepted member.
    await WorkspaceMember.create({
        workspace: workspace._id,
        user: member.userId,
        role: "MEMBER",
        status: "ACCEPTED",
        acceptedAt: new Date(),
        joinedAt: new Date(),
    });

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    const response = await cancelInvitation(
        workspace._id,
        invitation._id,
        member.accessToken
    );

    assert.equal(response.status, 403);

    const body = await response.json();

    assert.equal(body.success, false);

    // Verify that the invitation remains pending.
    const unchangedInvitation = await WorkspaceMember.findById(
        invitation._id
    );

    assert.equal(unchangedInvitation.status, "PENDING");
    assert.equal(unchangedInvitation.cancelledAt, null);
});

// Test 4: Unauthenticated users cannot cancel invitations.
test("Unauthenticated user cannot cancel a workspace invitation", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    const response = await cancelInvitation(
        workspace._id,
        invitation._id,
        null
    );

    assert.equal(response.status, 401);

    const body = await response.json();

    assert.equal(body.success, false);

    const unchangedInvitation = await WorkspaceMember.findById(
        invitation._id
    );

    assert.equal(unchangedInvitation.status, "PENDING");
    assert.equal(unchangedInvitation.cancelledAt, null);
});

// Test 5: A member from another workspace cannot cancel this invitation.
test("Member of another workspace cannot cancel an invitation", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();
    const otherUser = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    // The other user owns a different workspace.
    await createWorkspace(otherUser.accessToken);

    const response = await cancelInvitation(
        workspace._id,
        invitation._id,
        otherUser.accessToken
    );

    assert.equal(response.status, 403);

    const body = await response.json();
    assert.equal(body.success, false);

    const unchangedInvitation = await WorkspaceMember.findById(
        invitation._id
    );

    assert.equal(unchangedInvitation.status, "PENDING");
    assert.equal(unchangedInvitation.cancelledAt, null);
});

// Test 6: An accepted invitation cannot be cancelled.
test("Already accepted invitation cannot be cancelled", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    // First, accept the invitation.
    const acceptResponse = await acceptInvitation(
        workspace._id,
        invitation._id,
        invitee.accessToken
    );

    assert.equal(acceptResponse.status, 200);

    // Owner attempts to cancel the accepted invitation.
    const cancelResponse = await cancelInvitation(
        workspace._id,
        invitation._id,
        owner.accessToken
    );

    assert.equal(cancelResponse.status, 404);

    const body = await cancelResponse.json();
    assert.equal(body.success, false);

    // Verify membership remains accepted.
    const membership = await WorkspaceMember.findById(invitation._id);

    assert.equal(membership.status, "ACCEPTED");
    assert.ok(membership.acceptedAt);
    assert.ok(membership.joinedAt);
    assert.equal(membership.cancelledAt, null);
});

// Test 7: A declined invitation cannot be cancelled.
test("Already declined invitation cannot be cancelled", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    // Invitee declines the invitation.
    const declineResponse = await declineInvitation(
        workspace._id,
        invitation._id,
        invitee.accessToken
    );

    assert.equal(declineResponse.status, 200);

    // Owner attempts to cancel the declined invitation.
    const cancelResponse = await cancelInvitation(
        workspace._id,
        invitation._id,
        owner.accessToken
    );

    assert.equal(cancelResponse.status, 404);

    const body = await cancelResponse.json();
    assert.equal(body.success, false);

    // Verify the declined state remains unchanged.
    const membership = await WorkspaceMember.findById(invitation._id);

    assert.equal(membership.status, "DECLINED");
    assert.ok(membership.declinedAt);
    assert.equal(membership.cancelledAt, null);
    assert.equal(membership.acceptedAt, null);
    assert.equal(membership.joinedAt, null);
});

// Test 8: An already cancelled invitation cannot be cancelled again.
test("Already cancelled invitation cannot be cancelled again", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    // First cancellation.
    const firstResponse = await cancelInvitation(
        workspace._id,
        invitation._id,
        owner.accessToken
    );

    assert.equal(firstResponse.status, 200);

    // Attempt a second cancellation.
    const secondResponse = await cancelInvitation(
        workspace._id,
        invitation._id,
        owner.accessToken
    );

    assert.equal(secondResponse.status, 404);

    const body = await secondResponse.json();
    assert.equal(body.success, false);

    // Verify the original cancellation remains intact.
    const membership = await WorkspaceMember.findById(invitation._id);

    assert.equal(membership.status, "CANCELLED");
    assert.ok(membership.cancelledAt);
});

// Test 9: Cancellation rejects invalid workspace and invitation IDs.
test("Invitation cancellation rejects invalid IDs", async () => {
    const user = await createAuthenticatedUser();

    const response = await cancelInvitation(
        "invalid-workspace-id",
        "invalid-invitation-id",
        user.accessToken
    );

    assert.equal(response.status, 400);

    const body = await response.json();

    assert.equal(body.success, false);
});

// Test 10: A cancelled invitation can be sent again.
test("Cancelled invitation can be re-sent", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const firstInvitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    // Cancel the first invitation.
    const cancelResponse = await cancelInvitation(
        workspace._id,
        firstInvitation._id,
        owner.accessToken
    );

    assert.equal(cancelResponse.status, 200);

    // Invite the same user again.
    const reinviteResponse = await fetch(
        `${baseUrl}/api/v1/workspaces/${workspace._id}/invitations`,
        {
            method: "POST",
            headers: {
                Origin: env.CLIENT_URL,
                "Content-Type": "application/json",
                Authorization: `Bearer ${owner.accessToken}`,
            },
            body: JSON.stringify({
                email: invitee.email,
            }),
        }
    );

    assert.equal(reinviteResponse.status, 201);

    const membership = await WorkspaceMember.findOne({
        workspace: workspace._id,
        user: invitee.userId,
    });

    assert.ok(membership);
    assert.equal(membership.status, "PENDING");
    assert.equal(membership.role, "MEMBER");
    assert.equal(membership.acceptedAt, null);
    assert.equal(membership.declinedAt, null);
    assert.equal(membership.cancelledAt, null);
    assert.equal(membership.joinedAt, null);
    assert.ok(membership.invitedBy.equals(owner.userId));
});

