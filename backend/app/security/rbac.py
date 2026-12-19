from __future__ import annotations

from enum import Enum


class Role(str, Enum):
    SIGNER = "signer"
    LISTENER = "listener"
    COLLECTOR = "collector"
    EXPERT = "expert"
    DEVELOPER = "developer"


class Permission(str, Enum):
    PROFILE_READ = "profile:read"
    PROFILE_UPDATE = "profile:update"

    SESSION_START = "session:start"
    SESSION_STOP = "session:stop"
    SESSION_READ_OWN = "session:read_own"
    SESSION_READ_ALL = "session:read_all"

    TRANSCRIPT_READ_OWN = "transcript:read_own"
    TRANSCRIPT_READ_ALL = "transcript:read_all"

    VOCABULARY_READ = "vocabulary:read"
    VOCABULARY_WRITE = "vocabulary:write"
    VOCABULARY_VERIFY = "vocabulary:verify"

    CONSENT_READ = "consent:read"
    CONSENT_WRITE = "consent:write"

    DATASET_READ = "dataset:read"
    DATASET_WRITE = "dataset:write"

    MODEL_READ = "model:read"
    MODEL_TRAIN = "model:train"
    MODEL_EVALUATE = "model:evaluate"

    AUDIT_READ = "audit:read"
    USER_MANAGE = "user:manage"
    SETTINGS_MANAGE = "settings:manage"


ROLE_PERMISSIONS: dict[str, set[Permission]] = {
    Role.SIGNER.value: {
        Permission.PROFILE_READ,
        Permission.PROFILE_UPDATE,
        Permission.SESSION_START,
        Permission.SESSION_STOP,
        Permission.SESSION_READ_OWN,
        Permission.TRANSCRIPT_READ_OWN,
        Permission.VOCABULARY_READ,
        Permission.CONSENT_WRITE,
        Permission.MODEL_READ,
    },
    Role.LISTENER.value: {
        Permission.PROFILE_READ,
        Permission.PROFILE_UPDATE,
        Permission.SESSION_READ_ALL,
        Permission.TRANSCRIPT_READ_ALL,
        Permission.VOCABULARY_READ,
        Permission.MODEL_READ,
    },
    Role.COLLECTOR.value: {
        Permission.PROFILE_READ,
        Permission.PROFILE_UPDATE,
        Permission.SESSION_START,
        Permission.SESSION_STOP,
        Permission.SESSION_READ_ALL,
        Permission.TRANSCRIPT_READ_ALL,
        Permission.VOCABULARY_READ,
        Permission.VOCABULARY_WRITE,
        Permission.CONSENT_READ,
        Permission.CONSENT_WRITE,
        Permission.DATASET_READ,
        Permission.DATASET_WRITE,
        Permission.MODEL_READ,
    },
    Role.EXPERT.value: {
        Permission.PROFILE_READ,
        Permission.PROFILE_UPDATE,
        Permission.SESSION_READ_ALL,
        Permission.TRANSCRIPT_READ_ALL,
        Permission.VOCABULARY_READ,
        Permission.VOCABULARY_WRITE,
        Permission.VOCABULARY_VERIFY,
        Permission.CONSENT_READ,
        Permission.DATASET_READ,
        Permission.MODEL_READ,
    },
    Role.DEVELOPER.value: {permission for permission in Permission},
}

# The role that can never be removed or demoted when it is the last one.
ROLE_LABELS: dict[str, str] = {
    Role.SIGNER.value: "Signer",
    Role.LISTENER.value: "Hearing Listener",
    Role.COLLECTOR.value: "Data Collector",
    Role.EXPERT.value: "PSL Expert",
    Role.DEVELOPER.value: "Developer",
}


def permissions_for(role: str) -> set[Permission]:
    return ROLE_PERMISSIONS.get(role, set())


def has_permission(role: str, permission: Permission) -> bool:
    return permission in permissions_for(role)


def has_all_permissions(role: str, permissions: tuple[Permission, ...]) -> bool:
    granted = permissions_for(role)
    return all(permission in granted for permission in permissions)
