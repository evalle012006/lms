// src/lib/fund-transfer-rules.js

export function getFundTransferBranchId(user) {
    if (!user) return null;

    if (user.designatedBranchId) {
        return user.designatedBranchId;
    }

    if (user.designatedBranch) {
        try {
            const branches = Array.isArray(user.designatedBranch)
                ? user.designatedBranch
                : JSON.parse(user.designatedBranch);

            return Array.isArray(branches)
                ? branches[0] || null
                : null;
        } catch {
            return null;
        }
    }

    return null;
}

export function canApproveFundTransfer(transfer, user) {
    if (!transfer || !user?.role) {
        return false;
    }

    if (
        !transfer._id ||
        transfer.status !== "pending" ||
        transfer.deletedDate ||
        transfer.root ||
        transfer.system ||
        transfer.disable ||
        transfer.withError
    ) {
        return false;
    }

    const isFinance = user.role.shortCode === "finance";

    const isBranchApprover =
        user.role.rep === 3 ||
        user.role.rep === 4;

    if (!isFinance && !isBranchApprover) {
        return false;
    }

    const branchId = getFundTransferBranchId(user);

    const isGiverBranch =
        !!branchId &&
        transfer.giverBranchId === branchId;

    const isReceiverBranch =
        !!branchId &&
        transfer.receiverBranchId === branchId;

    if (isFinance) {
        if (isBranchApprover) {
            return false;
        }

        return (
            transfer.giverApprovalStatus === "approved" &&
            transfer.receiverApprovalStatus === "approved"
        );
    }

    return (
        (isGiverBranch &&
            transfer.giverApprovalStatus === "pending") ||
        (isReceiverBranch &&
            transfer.receiverApprovalStatus === "pending")
    );
}