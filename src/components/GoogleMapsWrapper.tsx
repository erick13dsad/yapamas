import React, { Component, useEffect, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  dispatchGmpMapUnavailable,
  dispatchGmpQuotaExceeded,
  GOOGLE_MAPS_API_KEY,
  HAS_GOOGLE_MAPS_KEY,
  isGoogleMapsQuotaError,
} from '../services/googleMapsClient';

interface BoundaryProps {
  children: React.ReactNode;
  onError: () => void;
  fallback: React.ReactNode;
}

interface BoundaryState {
  hasError: boolean;
}

class MapRenderBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { hasError: false };

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    if (isGoogleMapsQuotaError(error)) {
      dispatchGmpQuotaExceeded();
    }
    dispatchGmpMapUnavailable();
    this.props.onError();
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

interface GoogleMapsWrapperProps {
  children: React.ReactNode;
  fallback: React.ReactNode;
  onUnavailable?: () => void;
}

/**
 * Safely wraps @vis.gl/react-google-maps APIProvider with Spanish/Peru locale,
 * runtime error detection, and graceful fallback when the Maps API key is missing
 * or fails to initialize — guaranteeing the rest of Yapamas never breaks.
 */
export function GoogleMapsWrapper({
  children,
  fallback,
  onUnavailable,
}: GoogleMapsWrapperProps) {
  const [unavailable, setUnavailable] = useState<boolean>(
    () => !HAS_GOOGLE_MAPS_KEY || Boolean(typeof window !== 'undefined' && window.__gmpMapUnavailable)
  );
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;

  useEffect(() => {
    if (!HAS_GOOGLE_MAPS_KEY) {
      onUnavailableRef.current?.();
      return;
    }

    const handleUnavailable = () => {
      setUnavailable(true);
      onUnavailableRef.current?.();
    };

    window.addEventListener('gmp-map-unavailable', handleUnavailable);
    return () => {
      window.removeEventListener('gmp-map-unavailable', handleUnavailable);
    };
  }, []);

  if (unavailable || !HAS_GOOGLE_MAPS_KEY) {
    return <>{fallback}</>;
  }

  return (
    <MapRenderBoundary
      fallback={fallback}
      onError={() => {
        setUnavailable(true);
        onUnavailableRef.current?.();
      }}
    >
      <APIProvider
        apiKey={GOOGLE_MAPS_API_KEY}
        language="es"
        region="PE"
        libraries={['marker', 'places']}
        onError={(err) => {
          if (isGoogleMapsQuotaError(err)) {
            dispatchGmpQuotaExceeded();
          }
          dispatchGmpMapUnavailable();
          setUnavailable(true);
          onUnavailableRef.current?.();
        }}
      >
        {children}
      </APIProvider>
    </MapRenderBoundary>
  );
}
