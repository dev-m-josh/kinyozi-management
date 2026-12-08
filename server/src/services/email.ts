const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

function getEmailConfig() {
    const apiKey = process.env.BREVO_API_KEY?.trim();
    const fromName = process.env.EMAIL_FROM_NAME?.trim();
    const fromAddress = process.env.EMAIL_FROM_ADDRESS?.trim();
    const clientUrl = process.env.CLIENT_URL?.trim();

    if (!apiKey || !fromName || !fromAddress || !clientUrl) {
        return null;
    }

    return {
        apiKey,
        fromName,
        fromAddress,
        clientUrl: clientUrl.replace(/\/$/, ""),
    };
}

async function sendBrevoEmail(
    subject: string,
    toEmail: string,
    toName: string,
    htmlContent: string
): Promise<boolean> {
    const config = getEmailConfig();

    if (!config) {
        console.error(
            "Email configuration is incomplete. Check BREVO_API_KEY, EMAIL_FROM_NAME, EMAIL_FROM_ADDRESS and CLIENT_URL."
        );
        return false;
    }

    try {
        const response = await fetch(BREVO_ENDPOINT, {
            method: "POST",
            headers: {
                "api-key": config.apiKey,
                "content-type": "application/json",
                accept: "application/json",
            },
            body: JSON.stringify({
                sender: {
                    name: config.fromName,
                    email: config.fromAddress,
                },
                to: [
                    {
                        email: toEmail,
                        name: toName,
                    },
                ],
                subject,
                htmlContent,
            }),
        });

        const responseBody = await response.text();

        if (!response.ok) {
            console.error("Brevo email request rejected:", {
                status: response.status,
                response: responseBody.slice(0, 2000),
            });

            return false;
        }

        let messageId: string | undefined;

        try {
            const parsed = JSON.parse(responseBody);
            messageId = parsed.messageId;
        } catch {
            // Brevo may return a response without a JSON body.
        }

        console.info("Brevo accepted transactional email:", {
            subject,
            recipient: toEmail,
            messageId: messageId ?? "Not provided",
        });

        return true;
    } catch (error) {
        console.error(
            "Brevo transactional email request failed:",
            error instanceof Error ? error.message : "Unknown error"
        );

        return false;
    }
}

export async function sendVerificationEmail(
    toEmail: string,
    toName: string,
    token: string
): Promise<boolean> {
    const config = getEmailConfig();

    if (!config) {
        console.error("Cannot send verification email: email configuration is incomplete.");
        return false;
    }

    const url = `${config.clientUrl}/verify-email?token=${encodeURIComponent(token)}`;

    const htmlContent = `<!doctype html>
<html>
<body style="font-family:Arial,sans-serif;color:#26382d">
    <h1 style="color:#20352a">Verify your KinyoziPro email address</h1>
    <p>Hello ${escapeHtml(toName)}, verify your email address to activate your account features.</p>
    <p>This verification link expires in 24 hours.</p>
    <p>
        <a href="${escapeHtml(url)}"
           style="display:inline-block;padding:12px 18px;border-radius:8px;background:#20352a;color:#fff;text-decoration:none">
            Verify email
        </a>
    </p>
    <p>If the button does not work, open:</p>
    <p>${escapeHtml(url)}</p>
    <p>If you did not create a KinyoziPro account, you can ignore this email.</p>
</body>
</html>`;

    return sendBrevoEmail(
        "Verify your KinyoziPro email address",
        toEmail,
        toName,
        htmlContent
    );
}

export async function sendPasswordResetEmail(
    toEmail: string,
    toName: string,
    token: string
): Promise<boolean> {
    const config = getEmailConfig();

    if (!config) {
        console.error("Cannot send password reset email: email configuration is incomplete.");
        return false;
    }

    const url = `${config.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;

    const htmlContent = `<!doctype html>
<html>
<body style="font-family:Arial,sans-serif;color:#26382d">
    <h1 style="color:#20352a">Reset your KinyoziPro password</h1>
    <p>Hello ${escapeHtml(toName)}, a password reset was requested for your account.</p>
    <p>The reset link expires in 30 minutes.</p>
    <p>
        <a href="${escapeHtml(url)}"
           style="display:inline-block;padding:12px 18px;border-radius:8px;background:#20352a;color:#fff;text-decoration:none">
            Reset password
        </a>
    </p>
    <p>If the button does not work, open:</p>
    <p>${escapeHtml(url)}</p>
    <p>If you did not request this reset, ignore this email.</p>
</body>
</html>`;

    return sendBrevoEmail(
        "Reset your KinyoziPro password",
        toEmail,
        toName,
        htmlContent
    );
}

export async function sendBarberActivationEmail(toEmail: string, toName: string, token: string): Promise<boolean> {
    const config = getEmailConfig();

    if (!config) {
        console.error("Cannot send barber activation email: email configuration is incomplete.");
        return false;
    }

    const url = `${config.clientUrl}/activate-account?token=${encodeURIComponent(token)}`;

    const htmlContent = `<!doctype html>
<html>
<body style="font-family:Arial,sans-serif;color:#26382d">
    <h1 style="color:#20352a">Welcome to KinyoziPro</h1>
    <p>Hello ${escapeHtml(toName)},</p>
    <p>Your barber account has been created by your business owner.</p>
    <p>To activate your account, verify your email address and create your own password using the link below.</p>
    <p>This activation link expires in 24 hours and can only be used once.</p>
    <p>
        <a href="${escapeHtml(url)}"
           style="display:inline-block;padding:12px 18px;border-radius:8px;background:#20352a;color:#fff;text-decoration:none">
            Activate account and set password
        </a>
    </p>
    <p>If the button does not work, open:</p>
    <p>${escapeHtml(url)}</p>
    <p>If you were not expecting this invitation, please contact your business owner.</p>
</body>
</html>`;

    return sendBrevoEmail("Activate your KinyoziPro barber account", toEmail, toName, htmlContent);
}

export function isEmailConfigAvailable(): boolean {
    return getEmailConfig() !== null;
}

function escapeHtml(value: string): string {
    return value.replace(/[&<>'"]/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "'": "&#39;",
        '"': "&quot;",
    })[character]!);
}