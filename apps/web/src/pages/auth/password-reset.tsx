import { Link, useNavigate } from 'react-router';
import { messageResponseSchema, type MessageResponse } from '@damp/shared';
import { AuthLayout, linkClass } from '@/auth/auth-layout';
import { RequestLinkForm, SetPasswordWithLink, useLinkToken } from '@/auth/link-forms';

const backToSignIn = (
  <Link to="/login" className={linkClass}>
    Back to sign in
  </Link>
);

export function ForgotPasswordPage() {
  return (
    <AuthLayout
      title="Forgot your password?"
      description="Enter your registered e-mail address and we will send you a link to choose a new password."
      footer={backToSignIn}
    >
      <RequestLinkForm endpoint="/auth/password/forgot" submitLabel="Send reset link" />
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const token = useLinkToken();
  const navigate = useNavigate();

  if (!token) {
    return (
      <AuthLayout
        title="Reset your password"
        description="This page needs the link from your e-mail. Request a new one below."
        footer={backToSignIn}
      >
        <RequestLinkForm endpoint="/auth/password/forgot" submitLabel="Send reset link" />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Choose a new password" footer={backToSignIn}>
      <SetPasswordWithLink<MessageResponse>
        token={token}
        verifyEndpoint="/auth/password/reset/verify"
        submitEndpoint="/auth/password/reset"
        responseSchema={messageResponseSchema}
        submitLabel="Change password"
        intro={(preview) => (
          <>
            Choosing a new password for{' '}
            <span className="font-medium break-all">{preview.email}</span>. You will be signed out
            on every device.
          </>
        )}
        invalidLinkHelp={
          <Link to="/forgot-password" className={`${linkClass} text-sm`}>
            Request a new reset link
          </Link>
        }
        onDone={({ message }) => navigate('/login', { replace: true, state: { notice: message } })}
      />
    </AuthLayout>
  );
}
