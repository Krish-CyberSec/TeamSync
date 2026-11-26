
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

// Test 1: Invited user can decline an invitation.
test("Invited user can decline a workspace invitation", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    const response = await declineInvitation(
        workspace._id,
        invitation._id,
        invitee.accessToken
    );

    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.success, true);

    const updatedInvitation = await WorkspaceMember.findById(
        invitation._id
    );

    assert.ok(updatedInvitation);
    assert.equal(updatedInvitation.status, "DECLINED");
    assert.ok(updatedInvitation.declinedAt);
    assert.equal(updatedInvitation.acceptedAt, null);
    assert.equal(updatedInvitation.joinedAt, null);
});

// Test 2: Unauthenticated users cannot decline invitations.
test("Unauthenticated user cannot decline a workspace invitation", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    const response = await declineInvitation(
        workspace._id,
        invitation._id,
        null
    );

    const body = await response.json();

    assert.equal(response.status, 401);
    assert.equal(body.success, false);

    const unchangedInvitation = await WorkspaceMember.findById(
        invitation._id
    );

    assert.equal(unchangedInvitation.status, "PENDING");
});

// Test 3: Another user cannot decline someone else's invitation.
test("Different user cannot decline someone else's invitation", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();
    const differentUser = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    const response = await declineInvitation(
        workspace._id,
        invitation._id,
        differentUser.accessToken
    );

    const body = await response.json();

    assert.equal(response.status, 404);
    assert.equal(body.success, false);

    const unchangedInvitation = await WorkspaceMember.findById(
        invitation._id
    );

    assert.equal(unchangedInvitation.status, "PENDING");
});

// Test 4: An accepted invitation cannot be declined.
test("Already accepted invitation cannot be declined", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    const acceptResponse = await acceptInvitation(
        workspace._id,
        invitation._id,
        invitee.accessToken
    );

    assert.equal(acceptResponse.status, 200);

    const declineResponse = await declineInvitation(
        workspace._id,
        invitation._id,
        invitee.accessToken
    );

    const body = await declineResponse.json();

    assert.equal(declineResponse.status, 404);
    assert.equal(body.success, false);

    const unchangedInvitation = await WorkspaceMember.findById(
        invitation._id
    );

    assert.equal(unchangedInvitation.status, "ACCEPTED");
    assert.ok(unchangedInvitation.acceptedAt);
});

// Test 5: A declined invitation cannot be declined again.
test("Already declined invitation cannot be declined again", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    const firstResponse = await declineInvitation(
        workspace._id,
        invitation._id,
        invitee.accessToken
    );

    assert.equal(firstResponse.status, 200);

    const secondResponse = await declineInvitation(
        workspace._id,
        invitation._id,
        invitee.accessToken
    );

    const body = await secondResponse.json();

    assert.equal(secondResponse.status, 404);
    assert.equal(body.success, false);

    const unchangedInvitation = await WorkspaceMember.findById(
        invitation._id
    );

    assert.equal(unchangedInvitation.status, "DECLINED");
    assert.ok(unchangedInvitation.declinedAt);
});

// Test 6: Invalid IDs are rejected.
test("Invitation decline rejects invalid IDs", async () => {
    const user = await createAuthenticatedUser();

    const response = await declineInvitation(
        "invalid-workspace-id",
        "invalid-invitation-id",
        user.accessToken
    );

    const body = await response.json();

    assert.equal(response.status, 400);
    assert.equal(body.success, false);
});

// Test 7: Declining an invitation does not create accepted membership.
test("Declined invitation does not grant workspace membership", async () => {
    const owner = await createAuthenticatedUser();
    const invitee = await createAuthenticatedUser();

    const workspace = await createWorkspace(owner.accessToken);

    const invitation = await createPendingInvitation(
        workspace._id,
        owner.accessToken,
        invitee
    );

    const response = await declineInvitation(
        workspace._id,
        invitation._id,
        invitee.accessToken
    );

    assert.equal(response.status, 200);

    const membership = await WorkspaceMember.findOne({
        workspace: workspace._id,
        user: invitee.userId,
    });

    assert.ok(membership);
    assert.equal(membership.status, "DECLINED");
    assert.equal(membership.role, "MEMBER");
    assert.equal(membership.acceptedAt, null);
    assert.equal(membership.joinedAt, null);
    assert.ok(membership.declinedAt);
});
