import { useEffect, useState, useRef } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { mapAuthError } from '../utils/authErrorMapper';

export default function OAuthCallback() {
  const { provider } = useParams<{ provider: 'google' | 'microsoft' }>();
  const [searchParams] = useSearchParams();
  const { handleOAuthCallback } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const processedRef = useRef(false);

  useEffect(() => {
    const processCallback = async () => {
      if (processedRef.current) return;

      const code = searchParams.get('code');
      const state = searchParams.get('state');
      const providerError = searchParams.get('error') || searchParams.get('error_description');

      if (providerError) {
        setError(`Google sign-in was cancelled or encountered an error (${providerError}). Please try again.`);
        return;
      }

      if (!code || !state || !provider) {
        setError("Missing authorization parameters from Google. Please try again.");
        return;
      }

      processedRef.current = true;

      try {
        await handleOAuthCallback(provider as 'google' | 'microsoft', code, state);
        navigate('/pulse');
      } catch (err: any) {
        processedRef.current = false;
        const mapped = mapAuthError(err, "Google sign-in couldn't be completed. Please try again.");
        setError(mapped.message);
      }
    };

    processCallback();
  }, [provider, searchParams, handleOAuthCallback, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--canvas-bg)] p-4">
      <div className="max-w-md w-full p-8 cc-card-clean text-center">
        <div className="w-16 h-16 rounded-2xl bg-[#E6F2FC] border border-[#A9CFEF]/80 p-2 mx-auto mb-4 flex items-center justify-center">
          <img src="/logo-512.png" alt="CommandCenter logo" className="w-full h-full object-contain" />
        </div>
        {error ? (
          <div>
            <div className="w-12 h-12 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4 text-xl font-bold">
              !
            </div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">Authentication Failed</h2>
            <p className="text-gray-600 text-sm mb-6">{error}</p>
            <button
              onClick={() => navigate('/login')}
              className="btn-primary w-full"
            >
              Back to Sign In
            </button>
          </div>
        ) : (
          <div>
            <div className="spinner w-10 h-10 border-blue-600 mx-auto mb-4"></div>
            <h2 className="text-xl font-semibold text-gray-900 mb-2">
              Authenticating with {provider === 'google' ? 'Google' : 'Microsoft'}...
            </h2>
            <p className="text-sm text-gray-500">Please wait while we establish your secure session.</p>
          </div>
        )}
      </div>
    </div>
  );
}
