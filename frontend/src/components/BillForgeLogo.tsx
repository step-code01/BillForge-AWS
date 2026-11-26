export function BillForgeLogo({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      {/* Swiss geometric Forged-B monogram */}
      <path d="M4 3H8.2V21H4V3Z" fill="currentColor" />
      <path
        d="M9.8 3H15.8L19 6.2V8.4L16.2 11.2H9.8V3Z"
        fill="currentColor"
      />
      <path
        d="M9.8 12.8H17.2L20 15.6V18L17 21H9.8V12.8Z"
        fill="currentColor"
      />
    </svg>
  );
}
