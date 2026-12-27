import { z } from "zod";
import { isoTimestamp, uuid } from "../common/index.js";

export const permissionSchema = z
  .string()
  .regex(/^[a-z][a-z-]*:[a-z][a-z-]*$/, "permission must look like resource:action");
export type Permission = z.infer<typeof permissionSchema>;

export const roleSchema = z.object({
  id: z.string(),
  name: z.string(),
  permissions: z.array(permissionSchema),
});
export type Role = z.infer<typeof roleSchema>;

export const siteMembershipSchema = z.object({
  siteId: uuid,
  siteSlug: z.string(),
  roles: z.array(z.string()),
  permissions: z.array(permissionSchema),
});
export type SiteMembership = z.infer<typeof siteMembershipSchema>;

/** API-safe user. Never includes the password hash. */
export const userSchema = z.object({
  id: uuid,
  email: z.string().email(),
  displayName: z.string(),
  isPlatformAdmin: z.boolean(),
});
export type User = z.infer<typeof userSchema>;

export const authSessionSchema = z.object({
  user: userSchema,
  memberships: z.array(siteMembershipSchema),
  expiresAt: isoTimestamp,
});
export type AuthSession = z.infer<typeof authSessionSchema>;

export const loginRequestSchema = z.object({
  email: z.string().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const loginResponseSchema = authSessionSchema;
export type LoginResponse = AuthSession;

/** New passwords. bcrypt ignores anything past 72 bytes. */
export const newPasswordSchema = z.string().min(10, "Use at least 10 characters").max(72, "Use at most 72 characters");

export const changePasswordPayloadSchema = z.object({ currentPassword: z.string().min(1, "Enter your current password"), newPassword: newPasswordSchema });
export type ChangePasswordPayload = z.infer<typeof changePasswordPayloadSchema>;

export const userMembershipInputSchema = z.object({ siteId: uuid, role: z.string().min(1) });
export type UserMembershipInput = z.infer<typeof userMembershipInputSchema>;

const displayName = z.string().trim().min(1, "Name is required").max(100);

export const createUserPayloadSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  displayName,
  password: newPasswordSchema,
  memberships: z.array(userMembershipInputSchema).max(200).default([]),
});
export type CreateUserPayload = z.infer<typeof createUserPayloadSchema>;

export const updateUserPayloadSchema = z.object({
  displayName: displayName.optional(),
  isActive: z.boolean().optional(),
  password: newPasswordSchema.optional(),
  memberships: z.array(userMembershipInputSchema).max(200).optional(),
});
export type UpdateUserPayload = z.infer<typeof updateUserPayloadSchema>;

export interface ManagedUser {
  id: string;
  email: string;
  displayName: string;
  isPlatformAdmin: boolean;
  isActive: boolean;
  memberships: UserMembershipInput[];
}

export interface UserAdminData {
  users: ManagedUser[];
  sites: { id: string; name: string; roles: { id: string; name: string }[] }[];
}
