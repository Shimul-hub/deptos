import { Link, useNavigate } from 'react-router';
import { authResponseSchema, type AuthResponse } from '@damp/shared';
import { useAuth } from '@/auth/auth-context';
import { AuthLayout, linkClass } from '@/auth/auth-layout';
import { RequestLinkForm, SetPasswordWithLink, useLinkToken } from '@/auth/link-forms';

const backToSignIn = (
  <>
    Already activated?{' '}
    <Link to="/login" className={linkClass}>
      Sign in
    </Link>
  </>
);

export function ActivatePage() {
  const token = useLinkToken();
  const { setUser } = useAuth();
  const navigate = useNavigate();

  if (!token) {
    return (
      <AuthLayout
        title="Activate your account"
        description="The department has already created your account. Enter your registered e-mail address and we will send you a link to choose your password."
        footer={backToSignIn}
      >
        <RequestLinkForm endpoint="/auth/activation/request" submitLabel="Send activation link" />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Choose your password" footer={backToSignIn}>
      <SetPasswordWithLink<AuthResponse>
        token={token}
        verifyEndpoint="/auth/activation/verify"
        submitEndpoint="/auth/activation/complete"
        responseSchema={authResponseSchema}
        submitLabel="Activate account"
        intro={(preview) => (
          <>
            Welcome, <span className="font-medium">{preview.fullName}</span>. You will sign in with{' '}
            <span className="font-medium break-all">{preview.email}</span>.
          </>
        )}
        invalidLinkHelp={
          <Link to="/activate" reloadDocument className={`${linkClass} text-sm`}>
            Request a new activation link
          </Link>
        }
        onDone={({ user }) => {
          setUser(user);
          navigate('/', { replace: true });
        }}
      />
    </AuthLayout>
  );
}
