import React from 'react';
import { RectFlange3DMesh } from '../../core/components/RectFlange3DMesh';
import type { BichVParams, FlangeScene3DProps } from '../../core/types';

export const BichV8Scene3D: React.FC<FlangeScene3DProps<BichVParams>> = ({
  params,
  computed,
  showDuct,
  explode,
  onQuickInteract,
  onMeshContextMenu,
}) => {
  return (
    <RectFlange3DMesh
      flangeType="bich-v8"
      params={{ ...params, wingA: 30, wingB: 80, ductType: 'normal' }}
      computed={computed}
      showDuct={showDuct}
      explode={explode}
      onQuickInteract={onQuickInteract}
      onMeshContextMenu={onMeshContextMenu}
    />
  );
};
